/**
 * Builds a JSON-serializable index per prompt at content-build time and
 * matches player input against it at request time.
 */
import { osaDistance, fuzzyLimit, phoneticCodes, soundsAlike } from './distance';
import { compactKey, foldYears, legacyNormalizeKey, normalizeKey, sortedKey, stem, wordsOf } from './normalize';

export interface MatchableAnswer {
  id: string;
  /** Canonical name first, then aliases. */
  names: readonly string[];
  /** Exact and spacing/word-order matches only; no typo tolerance, no derived aliases. */
  exactOnly?: boolean;
}

export interface MatchIndex {
  fuzzy: boolean;
  exact: Record<string, string[]>;
  compact: Record<string, string[]>;
  sorted: Record<string, string[]>;
  /** [compact key, answer id], only for answers that allow typo tolerance. */
  fuzzyKeys: Array<[string, string]>;
  /**
   * "What they meant" keys: each name with filler and type words removed
   * ("Novack Café" → "novack", "Golf Club" → "golf"), words sorted. Optional
   * so banks generated before this change still load; absent means off.
   */
  core?: Record<string, string[]>;
  /** Names with only filler words dropped and plurals folded ("the hop" = "hop", "pines" = "pine"). */
  loose?: Record<string, string[]>;
  /** [compact core key, answer id] for typos in the core ("novak" → Novack Café). */
  coreFuzzyKeys?: Array<[string, string]>;
  /** [core words in order, answer id], for leading-words matches ("murphys" → Murphy's on the Green). */
  coreWords?: Array<[string, string]>;
  /** Extra type words for this prompt, on top of TYPE_WORDS. */
  typeWords?: string[];
  /** Distinctive stemmed word → answer ids ("hanlon" → Phil Hanlon). 5+ letters, or 4 when only one answer has it. */
  distinct?: Record<string, string[]>;
  /** [stemmed core words joined by space, answer id] for multi-word names, for subset matches. */
  tokenSets?: Array<[string, string]>;
  /** Double Metaphone code → [stemmed core word, answer id], words of 4+ letters. */
  phonetic?: Record<string, Array<[string, string]>>;
  /** [compact core key, answer id] for 4-letter cores, which the normal typo keys skip. */
  shortKeys?: Array<[string, string]>;
}

export type MatchStage =
  | 'exact' | 'compact' | 'sorted' | 'loose' | 'core' | 'fuzzy' | 'core_fuzzy' | 'prefix' | 'token' | 'subset' | 'sounds';

/** Stages that changed what the player typed enough to ask them to confirm. */
export const CORRECTING_STAGES: ReadonlySet<MatchStage> = new Set<MatchStage>(['fuzzy', 'core_fuzzy', 'core', 'prefix', 'token', 'subset', 'sounds']);

/** Words that join a name but never tell two answers apart. */
const FILLER = new Set(['the', 'a', 'an', 'of', 'at', 'on', 'in', 'and', 'for']);

/**
 * Words that say what *kind* of thing an answer is, so players add or drop
 * them freely: "golf club" means Golf, "novack" means Novack Café. Keep this
 * list to words that are never the distinctive part of a name.
 */
export const TYPE_WORDS: readonly string[] = [
  // places to eat
  'cafe', 'restaurant', 'bakery', 'bar', 'grill', 'pub', 'tavern', 'diner', 'kitchen', 'eatery', 'deli', 'bistro', 'market', 'store', 'shop',
  // groups
  'club', 'team', 'society', 'association', 'organization', 'group',
  // buildings & spaces
  'hall', 'room', 'center', 'centre', 'building', 'library', 'dining', 'house', 'lodge', 'pond', 'green', 'field', 'path', 'trail',
  // the obvious
  'dartmouth', 'college', 'hanover',
];

/** Type words are compared stemmed, like everything else. */
function typeWordSet(extra: readonly string[] = []): Set<string> {
  return new Set([...TYPE_WORDS, ...extra].map((w) => stem(normalizeKey(w))));
}

function looseKeyOf(key: string): string {
  return foldYears(key).split(' ').map(stem).filter((w) => w && !FILLER.has(w)).sort().join(' ');
}

function coreWordsOf(key: string, typeWords: ReadonlySet<string>): string[] {
  return key.split(' ').map(stem).filter((w) => w && !FILLER.has(w) && !typeWords.has(w));
}

export type MatchResult =
  | { kind: 'match'; answerId: string; stage: MatchStage; distance: number }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'miss' }
  | { kind: 'empty' };

export interface IndexCollision {
  stage: 'exact' | 'compact' | 'sorted';
  key: string;
  answerIds: string[];
}

function addKey(map: Record<string, string[]>, key: string, id: string): void {
  if (!key) return;
  const list = (map[key] ??= []);
  if (!list.includes(id)) list.push(id);
}

export interface IndexOptions {
  /** Typo tolerance (default on). Off also turns off `partial` and the derived aliases. */
  fuzzy?: boolean;
  /** Match on the distinctive words, ignoring type words (default on). */
  partial?: boolean;
  /** Accept the leading words of a longer name (default on; consider off for people). */
  prefix?: boolean;
  /** Match one distinctive word of a longer name, e.g. a last name (default on). */
  distinct?: boolean;
  /** Match any subset of a name's distinctive words (default on). */
  subset?: boolean;
  /** Alias each multi-word canonical name by its initials, when unclaimed (default on; consider off for people). */
  acronyms?: boolean;
  /** Alias the parts of hyphenated/slashed names, when unclaimed (default on). */
  compounds?: boolean;
  /** Extra type words for this prompt. */
  typeWords?: readonly string[];
}

const SEPARATORS = /[-\u2010-\u2015/]+/;

/** "Baker-Berry Library" → Baker, Berry, Baker Library, Berry Library. */
function compoundVariants(name: string): string[] {
  const tokens = name.trim().split(/\s+/);
  const out: string[] = [];
  tokens.forEach((token, i) => {
    const parts = token.split(SEPARATORS).filter((p) => normalizeKey(p).length >= 3);
    if (parts.length < 2) return;
    for (const part of parts) {
      out.push(part);
      if (tokens.length > 1) out.push([...tokens.slice(0, i), part, ...tokens.slice(i + 1)].join(' '));
    }
  });
  return out;
}

/** Initials of a 2–5 word name, with and without filler words ("Students for Life" → "sfl", "sl"). */
function acronymsOf(name: string): string[] {
  // Raw words, so "First Year Trips" gives "fyt" rather than "1yt".
  const words = wordsOf(name);
  if (words[0] === 'the') words.shift();
  if (words.length < 2 || words.length > 5) return [];
  const content = words.filter((w) => !FILLER.has(w));
  const out = [words.map((w) => w[0]).join('')];
  if (content.length >= 2 && content.length !== words.length) out.push(content.map((w) => w[0]).join(''));
  return out;
}

interface Offer {
  answer: MatchableAnswer;
  name: string;
  ids: Set<string>;
}

export function buildIndex(
  answers: readonly MatchableAnswer[],
  options: IndexOptions = {},
): { index: MatchIndex; collisions: IndexCollision[] } {
  const index: MatchIndex = {
    fuzzy: options.fuzzy ?? true,
    exact: Object.create(null),
    compact: Object.create(null),
    sorted: Object.create(null),
    fuzzyKeys: [],
  };
  const partial = index.fuzzy && (options.partial ?? true);
  const prefix = partial && (options.prefix ?? true);
  const typeWords = typeWordSet(options.typeWords);
  if (partial) {
    index.core = Object.create(null);
    index.loose = Object.create(null);
    index.coreFuzzyKeys = [];
    index.shortKeys = [];
    index.phonetic = Object.create(null);
    if (prefix) index.coreWords = [];
    if (options.distinct ?? true) index.distinct = Object.create(null);
    if (options.subset ?? true) index.tokenSets = [];
    if (options.typeWords?.length) index.typeWords = options.typeWords.map(normalizeKey);
  }
  const seen = new Set<string>();
  const once = (tag: string): boolean => !seen.has(tag) && !!seen.add(tag);
  const tokenOwners = new Map<string, Set<string>>();

  const addName = (answer: MatchableAnswer, name: string, canonical: boolean): void => {
    const key = normalizeKey(name);
    if (!key) return;
    const id = answer.id;
    const compact = compactKey(key);
    addKey(index.exact, key, id);
    addKey(index.compact, compact, id);
    addKey(index.sorted, sortedKey(key), id);
    if (!index.fuzzy || answer.exactOnly) return;
    if (fuzzyLimit(compact.length) > 0 && once(`${compact}\u0000${id}`)) index.fuzzyKeys.push([compact, id]);
    if (!partial) return;

    addKey(index.loose!, looseKeyOf(key), id);
    const words = coreWordsOf(key, typeWords);
    const sorted = [...words].sort().join(' ');
    const flat = compactKey(sorted);
    if (flat.length >= 3) {
      addKey(index.core!, sorted, id);
      // Typo keys keep word order, so the first-letter rule still means something.
      const inOrder = compactKey(words.join(' '));
      if (fuzzyLimit(inOrder.length) > 0 && once(`c${inOrder}\u0000${id}`)) index.coreFuzzyKeys!.push([inOrder, id]);
      if (inOrder.length === 4 && once(`s${inOrder}\u0000${id}`)) index.shortKeys!.push([inOrder, id]);
    }
    const seq = words.join(' ');
    // Leading words only of the canonical name: "collis" shouldn't reach
    // Colly P through its alias "collis pasta".
    if (index.coreWords && canonical && words.length >= 2 && once(`w${seq}\u0000${id}`)) index.coreWords.push([seq, id]);
    if (index.tokenSets && words.length >= 2) {
      const set = [...new Set(words)].join(' ');
      if (once(`t${set}\u0000${id}`)) index.tokenSets.push([set, id]);
    }
    for (const word of new Set(words)) {
      if (!/^[a-z]{4,}$/.test(word)) continue;
      if (index.distinct) {
        const owners = tokenOwners.get(word) ?? new Set<string>();
        tokenOwners.set(word, owners.add(id));
      }
      if ((words.length === 1 || word.length >= 5) && once(`p${word}\u0000${id}`)) {
        for (const code of phoneticCodes(word)) (index.phonetic![code] ??= []).push([word, id]);
      }
    }
  };

  for (const answer of answers) {
    for (const [nameIndex, name] of answer.names.entries()) addName(answer, name, nameIndex === 0);
  }

  // Derived aliases never take a key that something else already owns, and
  // two answers deriving the same key both lose it.
  const free = (key: string): boolean =>
    !lookup(index.exact, key) && !lookup(index.compact, compactKey(key)) && !lookup(index.sorted, sortedKey(key));
  const derive = (make: (answer: MatchableAnswer) => string[]): Array<[string, Offer]> => {
    const offers = new Map<string, Offer>();
    for (const answer of answers) {
      if (answer.exactOnly) continue;
      for (const name of make(answer)) {
        const key = normalizeKey(name);
        if (!key) continue;
        const offer = offers.get(key) ?? { answer, name, ids: new Set<string>() };
        offers.set(key, offer);
        offer.ids.add(answer.id);
      }
    }
    return [...offers].filter(([, offer]) => offer.ids.size === 1);
  };

  if (index.fuzzy && (options.compounds ?? true)) {
    for (const [key, { answer, name }] of derive((a) => a.names.flatMap(compoundVariants))) {
      if (!free(key) || FILLER.has(key) || typeWords.has(stem(key))) continue;
      addName(answer, name, false);
    }
  }
  if (index.fuzzy && (options.acronyms ?? true)) {
    for (const [key, { answer }] of derive((a) => acronymsOf(a.names[0] ?? ''))) {
      if (!free(key) || FILLER.has(key) || typeWords.has(stem(key))) continue;
      addKey(index.exact, key, answer.id);
      addKey(index.compact, compactKey(key), answer.id);
      addKey(index.sorted, sortedKey(key), answer.id);
    }
  }

  if (index.distinct) {
    for (const [word, ids] of tokenOwners) {
      if (word.length >= 5) index.distinct[word] = [...ids].sort();
    }
  }

  const collisions: IndexCollision[] = [];
  for (const stage of ['exact', 'compact', 'sorted'] as const) {
    for (const [key, ids] of Object.entries(index[stage])) {
      if (ids.length > 1) collisions.push({ stage, key, answerIds: [...ids] });
    }
  }
  return { index, collisions };
}

function lookup(map: Record<string, string[]>, key: string): string[] | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/** One id → match, several → ambiguous, none → null. */
function pick(ids: readonly string[] | undefined, stage: MatchStage, distance = 0): MatchResult | null {
  const list = [...new Set(ids ?? [])].sort();
  if (list.length === 1) return { kind: 'match', answerId: list[0]!, stage, distance };
  return list.length > 1 ? { kind: 'ambiguous', candidates: list } : null;
}

function fromNear(near: { ids: string[]; distance: number }, stage: MatchStage): MatchResult {
  return pick(near.ids, stage, near.distance)!;
}

/** The three spelling-only stages, for one normalized probe. */
function exactFamily(index: MatchIndex, key: string): MatchResult | null {
  const stages: Array<[MatchStage, Record<string, string[]>, string]> = [
    ['exact', index.exact, key],
    ['compact', index.compact, compactKey(key)],
    ['sorted', index.sorted, sortedKey(key)],
  ];
  for (const [stage, map, probe] of stages) {
    const ids = lookup(map, probe);
    if (!ids || ids.length === 0) continue;
    if (ids.length === 1) return { kind: 'match', answerId: ids[0]!, stage, distance: 0 };
    return { kind: 'ambiguous', candidates: [...ids] };
  }
  return null;
}

/**
 * Stages in order: exact, compact, sorted (spelling only); loose (filler,
 * plurals, years); core (type words dropped); fuzzy (typos in the whole name);
 * core_fuzzy (typos in the core); prefix (leading words); token (one
 * distinctive word); subset (some of the distinctive words); sounds
 * (Double Metaphone); and a 4-letter core_fuzzy fallback.
 */
export function matchInput(index: MatchIndex, input: string): MatchResult {
  const key = normalizeKey(input);
  if (!key) return { kind: 'empty' };
  const compact = compactKey(key);

  // Banks serialized before number/acronym folding were keyed the old way.
  const legacy = legacyNormalizeKey(input);
  for (const probe of legacy && legacy !== key ? [key, legacy] : [key]) {
    const hit = exactFamily(index, probe);
    if (hit) return hit;
  }

  if (!index.fuzzy) return { kind: 'miss' };

  // Only filler words, plurals or a 4-digit year differ: same answer, nothing to confirm.
  if (index.loose) {
    const hit = pick(lookup(index.loose, looseKeyOf(key)), 'loose');
    if (hit) return hit;
  }

  // The same words with type words dropped: "golf club" → Golf, "novack" → Novack Café.
  const words = index.core ? coreWordsOf(key, typeWordSet(index.typeWords)) : [];
  const coreFlat = compactKey([...words].sort().join(' '));
  if (index.core && coreFlat.length >= 3) {
    const hit = pick(lookup(index.core, [...words].sort().join(' ')), 'core');
    if (hit) return hit;
  }

  const whole = nearest(index.fuzzyKeys, compact);
  if (whole) return fromNear(whole, 'fuzzy');

  // Typos in the distinctive words, in the order typed. The input's own first
  // letter must survive ("w lebanon" is not Lebanon).
  const coreInOrder = compactKey(words.join(' '));
  if (index.coreFuzzyKeys && coreInOrder.length >= 3 && coreInOrder[0] === compact[0]) {
    const near = nearest(index.coreFuzzyKeys, coreInOrder);
    if (near) return fromNear(near, 'core_fuzzy');
  }

  // The leading words of a longer name: "murphys" → Murphy's on the Green,
  // "tuk tuk" → Tuk Tuk Thai. One word must be 4+ letters to count.
  if (index.coreWords && words.length > 0 && (words.length >= 2 || words[0]!.length >= 4)) {
    const hits: string[] = [];
    for (const [seq, id] of index.coreWords) {
      const theirs = seq.split(' ');
      if (theirs.length > words.length && words.every((w, i) => w === theirs[i])) hits.push(id);
    }
    const hit = pick(hits, 'prefix');
    if (hit) return hit;
  }

  // One distinctive word anywhere in a name: "hanlon" → Phil Hanlon.
  if (words.length === 1) {
    const hit = tokenMatch(index, words[0]!);
    if (hit) return hit;
  }

  // Every typed word is one of an answer's distinctive words: "bonfire walk" → "Walking around the bonfire".
  const hit = subsetMatch(index, words);
  if (hit) return hit;

  return soundsLike(index, key, words) ?? shortFallback(index, coreInOrder) ?? { kind: 'miss' };
}

/** A different first letter normally rules a key out ("w lebanon" isn't "lebanon"). */
const INITIAL_CLASSES = ['ckq', 'csz', 'gj', 'fpv', 'iy'];

function similarInitials(a: string, b: string): boolean {
  return INITIAL_CLASSES.some((group) => group.includes(a) && group.includes(b));
}

/**
 * Typo distance between two keys, or limit + 1 when they're too far apart.
 * Same first letter is required, except for one swapped look-alike initial on
 * words of 6+ letters ("cemeny" → "kemeny"). Shorter words stay strict.
 */
function keyDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  if (a[0] !== b[0]) {
    const lookalike = a.length >= 6 && a.length === b.length && a.slice(1) === b.slice(1) && similarInitials(a[0]!, b[0]!);
    return lookalike ? 1 : limit + 1;
  }
  return osaDistance(a, b, limit);
}

/** Closest keys within typo distance. */
function nearest(keys: ReadonlyArray<[string, string]>, probe: string): { ids: string[]; distance: number } | null {
  const limit = fuzzyLimit(probe.length);
  if (limit === 0) return null;
  let best = limit + 1;
  let ids = new Set<string>();
  for (const [candidateKey, id] of keys) {
    const d = keyDistance(probe, candidateKey, limit);
    if (d > limit) continue;
    if (d < best) {
      best = d;
      ids = new Set([id]);
    } else if (d === best) {
      ids.add(id);
    }
  }
  return ids.size ? { ids: [...ids].sort(), distance: best } : null;
}

function tokenMatch(index: MatchIndex, word: string): MatchResult | null {
  if (!index.distinct || word.length < 5) return null;
  const hit = pick(lookup(index.distinct, word), 'token');
  if (hit || word.length < 6) return hit;
  // Long words get one typo: "beilok" → Sian Beilock.
  const pairs = Object.entries(index.distinct).flatMap(([token, ids]) => ids.map((id): [string, string] => [token, id]));
  const near = nearest(pairs, word);
  return near ? fromNear(near, 'token') : null;
}

function subsetMatch(index: MatchIndex, words: readonly string[]): MatchResult | null {
  const typed = [...new Set(words)];
  if (!index.tokenSets || typed.length === 0 || (typed.length < 2 && typed[0]!.length < 6)) return null;
  const hits: string[] = [];
  for (const [seq, id] of index.tokenSets) {
    const theirs = seq.split(' ');
    if (typed.every((w) => theirs.includes(w))) hits.push(id);
  }
  return pick(hits, 'subset');
}

/**
 * Last resort for sound-alikes (Double Metaphone plus a closeness check).
 * Multi-word input: every word matches exactly except one, which sounds the
 * same and shares its first letter ("kyle hendrix" finds "Kyle Hendricks"). Input with one distinctive word
 * of 4+ letters: that word sounds like a word of a name, first letter or not
 * ("phoco" → Foco, "occum" → Occom).
 */
function soundsLike(index: MatchIndex, key: string, words: readonly string[]): MatchResult | null {
  const found = new Set<string>();
  const typed = key.split(' ');
  if (typed.length >= 2) {
    // Answers opted out of typo tolerance are excluded here too.
    const allowed = new Set(index.fuzzyKeys.map(([, id]) => id));
    for (const [name, ids] of Object.entries(index.exact)) {
      const other = name.split(' ');
      if (other.length !== typed.length) continue;
      let differing = 0;
      let ok = true;
      for (let i = 0; i < typed.length && ok; i++) {
        if (typed[i] === other[i]) continue;
        differing += 1;
        const a = typed[i]!;
        const b = other[i]!;
        ok = differing === 1 && a.length >= 4 && b.length >= 4 && a[0] === b[0] && soundsAlike(a, b);
      }
      if (ok && differing === 1) ids.filter((id) => allowed.has(id)).forEach((id) => found.add(id));
    }
  }
  const word = words.length === 1 ? words[0]! : '';
  if (index.phonetic && /^[a-z]{4,}$/.test(word)) {
    for (const code of phoneticCodes(word)) {
      for (const [theirs, id] of lookup2(index.phonetic, code)) if (soundsAlike(word, theirs)) found.add(id);
    }
  }
  return pick([...found], 'sounds');
}

function lookup2(map: Record<string, Array<[string, string]>>, key: string): Array<[string, string]> {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key]! : [];
}

/**
 * 4-letter cores get no typo keys (fuzzyLimit is 0 under 5), so allow one edit
 * here, but only when exactly one answer is that close and no other answer's
 * key sits within one edit of it ("foco" vs "food" would be a coin flip).
 */
function shortFallback(index: MatchIndex, core: string): MatchResult | null {
  if (!index.shortKeys || core.length !== 4) return null;
  const near = index.shortKeys.filter(([k]) => k[0] === core[0] && osaDistance(core, k, 1) <= 1);
  if (new Set(near.map(([, id]) => id)).size !== 1) return null;
  const [target, id] = near[0]!;
  const others = [...index.shortKeys, ...index.fuzzyKeys, ...(index.coreFuzzyKeys ?? [])];
  const crowded = others.some(([k, other]) => other !== id && Math.abs(k.length - 4) <= 1 && osaDistance(target, k, 1) <= 1);
  return crowded ? null : { kind: 'match', answerId: id, stage: 'core_fuzzy', distance: 1 };
}

/** Pairs of answers whose keys sit within typo distance of each other. */
export function findNearNeighbors(index: MatchIndex): Array<{ a: string; b: string; keyA: string; keyB: string; distance: number }> {
  const out: Array<{ a: string; b: string; keyA: string; keyB: string; distance: number }> = [];
  const seen = new Set<string>();
  const keys = index.fuzzyKeys;
  for (let i = 0; i < keys.length; i++) {
    const [ka, ia] = keys[i]!;
    for (let j = i + 1; j < keys.length; j++) {
      const [kb, ib] = keys[j]!;
      if (ia === ib) continue;
      const limit = fuzzyLimit(Math.min(ka.length, kb.length));
      if (limit === 0) continue;
      const d = keyDistance(ka, kb, limit);
      if (d > limit) continue;
      const pair = [ia, ib].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push({ a: ia, b: ib, keyA: ka, keyB: kb, distance: d });
    }
  }
  return out;
}
