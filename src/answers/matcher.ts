/**
 * Builds a JSON-serializable index per prompt at content-build time and
 * matches player input against it at request time.
 */
import { osaDistance, fuzzyLimit } from './distance';
import { compactKey, normalizeKey, sortedKey } from './normalize';

export interface MatchableAnswer {
  id: string;
  /** Canonical name first, then aliases. */
  names: readonly string[];
  /** Exact and spacing/word-order matches only; no typo tolerance. */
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
}

export type MatchStage = 'exact' | 'compact' | 'sorted' | 'loose' | 'core' | 'fuzzy' | 'core_fuzzy' | 'prefix' | 'sounds';

/** Stages that changed what the player typed enough to ask them to confirm. */
export const CORRECTING_STAGES: ReadonlySet<MatchStage> = new Set<MatchStage>(['fuzzy', 'core_fuzzy', 'core', 'prefix', 'sounds']);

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
  // buildings
  'hall', 'center', 'centre', 'building', 'library', 'dining',
  // the obvious
  'dartmouth', 'college', 'hanover',
];

/** Singular-ish form so "murphy" meets "murphys" and "clubs" meets "club". */
function stem(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function looseKeyOf(key: string): string {
  return key.split(' ').map(stem).filter((w) => w && !FILLER.has(w)).sort().join(' ');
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
  /** Typo tolerance (default on). Off also turns off `partial`. */
  fuzzy?: boolean;
  /** Match on the distinctive words, ignoring type words (default on). */
  partial?: boolean;
  /** Accept the leading words of a longer name (default on; consider off for people). */
  prefix?: boolean;
  /** Extra type words for this prompt. */
  typeWords?: readonly string[];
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
  const seenFuzzy = new Set<string>();
  const partial = index.fuzzy && (options.partial ?? true);
  const prefix = partial && (options.prefix ?? true);
  const typeWords = new Set([...TYPE_WORDS, ...(options.typeWords ?? [])].map(normalizeKey));
  if (partial) {
    index.core = Object.create(null);
    index.loose = Object.create(null);
    index.coreFuzzyKeys = [];
    if (prefix) index.coreWords = [];
    if (options.typeWords?.length) index.typeWords = options.typeWords.map(normalizeKey);
  }
  const seenCore = new Set<string>();

  for (const answer of answers) {
    for (const [nameIndex, name] of answer.names.entries()) {
      const key = normalizeKey(name);
      if (!key) continue;
      const compact = compactKey(key);
      addKey(index.exact, key, answer.id);
      addKey(index.compact, compact, answer.id);
      addKey(index.sorted, sortedKey(key), answer.id);
      if (index.fuzzy && !answer.exactOnly && fuzzyLimit(compact.length) > 0) {
        const tag = `${compact}\u0000${answer.id}`;
        if (!seenFuzzy.has(tag)) {
          seenFuzzy.add(tag);
          index.fuzzyKeys.push([compact, answer.id]);
        }
      }
      if (partial && !answer.exactOnly) {
        addKey(index.loose!, looseKeyOf(key), answer.id);
        const words = coreWordsOf(key, typeWords);
        const sorted = [...words].sort().join(' ');
        const flat = compactKey(sorted);
        if (flat.length >= 3) {
          addKey(index.core!, sorted, answer.id);
          const tag = `c${flat}\u0000${answer.id}`;
          // Typo keys keep word order, so the first-letter rule still means something.
          const inOrder = compactKey(words.join(' '));
          if (fuzzyLimit(inOrder.length) > 0 && !seenCore.has(tag)) {
            seenCore.add(tag);
            index.coreFuzzyKeys!.push([inOrder, answer.id]);
          }
        }
        const seq = words.join(' ');
        const tag = `w${seq}\u0000${answer.id}`;
        // Leading words only of the canonical name: "collis" shouldn't reach
        // Colly P through its alias "collis pasta".
        if (index.coreWords && nameIndex === 0 && words.length >= 2 && !seenCore.has(tag)) {
          seenCore.add(tag);
          index.coreWords.push([seq, answer.id]);
        }
      }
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

export function matchInput(index: MatchIndex, input: string): MatchResult {
  const key = normalizeKey(input);
  if (!key) return { kind: 'empty' };
  const compact = compactKey(key);

  const stages: Array<[MatchStage, Record<string, string[]>, string]> = [
    ['exact', index.exact, key],
    ['compact', index.compact, compact],
    ['sorted', index.sorted, sortedKey(key)],
  ];
  for (const [stage, map, probe] of stages) {
    const ids = lookup(map, probe);
    if (!ids || ids.length === 0) continue;
    if (ids.length === 1) return { kind: 'match', answerId: ids[0]!, stage, distance: 0 };
    return { kind: 'ambiguous', candidates: [...ids] };
  }

  if (!index.fuzzy) return { kind: 'miss' };

  // Only filler words or plurals differ: same answer, nothing to confirm.
  if (index.loose) {
    const ids = lookup(index.loose, looseKeyOf(key));
    if (ids && ids.length === 1) return { kind: 'match', answerId: ids[0]!, stage: 'loose', distance: 0 };
    if (ids && ids.length > 1) return { kind: 'ambiguous', candidates: [...ids].sort() };
  }

  // The same words with type words dropped: "golf club" → Golf, "novack" → Novack Café.
  const typeWords = index.core ? new Set([...TYPE_WORDS.map(normalizeKey), ...(index.typeWords ?? [])]) : null;
  const words = typeWords ? coreWordsOf(key, typeWords) : [];
  const coreFlat = compactKey([...words].sort().join(' '));
  if (index.core && coreFlat.length >= 3) {
    const ids = lookup(index.core, [...words].sort().join(' '));
    if (ids && ids.length === 1) return { kind: 'match', answerId: ids[0]!, stage: 'core', distance: 0 };
    if (ids && ids.length > 1) return { kind: 'ambiguous', candidates: [...ids].sort() };
  }

  const whole = nearest(index.fuzzyKeys, compact);
  if (whole) return whole.ids.length === 1
    ? { kind: 'match', answerId: whole.ids[0]!, stage: 'fuzzy', distance: whole.distance }
    : { kind: 'ambiguous', candidates: whole.ids };

  // Typos in the distinctive words, in the order typed. The input's own first
  // letter must survive ("w lebanon" is not Lebanon).
  const coreInOrder = compactKey(words.join(' '));
  if (index.coreFuzzyKeys && coreInOrder.length >= 3 && coreInOrder[0] === compact[0]) {
    const near = nearest(index.coreFuzzyKeys, coreInOrder);
    if (near) return near.ids.length === 1
      ? { kind: 'match', answerId: near.ids[0]!, stage: 'core_fuzzy', distance: near.distance }
      : { kind: 'ambiguous', candidates: near.ids };
  }

  // The leading words of a longer name: "murphys" → Murphy's on the Green,
  // "tuk tuk" → Tuk Tuk Thai. One word must be 4+ letters to count.
  if (index.coreWords && words.length > 0 && (words.length >= 2 || words[0]!.length >= 4)) {
    const hits = new Set<string>();
    for (const [seq, id] of index.coreWords) {
      const theirs = seq.split(' ');
      if (theirs.length > words.length && words.every((w, i) => w === theirs[i])) hits.add(id);
    }
    if (hits.size === 1) return { kind: 'match', answerId: [...hits][0]!, stage: 'prefix', distance: 0 };
    if (hits.size > 1) return { kind: 'ambiguous', candidates: [...hits].sort() };
  }
  return soundsLike(index, key);
}

/** Closest keys within typo distance; a different first letter never counts ("w lebanon" isn't "lebanon"). */
function nearest(keys: ReadonlyArray<[string, string]>, probe: string): { ids: string[]; distance: number } | null {
  const limit = fuzzyLimit(probe.length);
  if (limit === 0) return null;
  let best = limit + 1;
  let ids = new Set<string>();
  for (const [candidateKey, id] of keys) {
    if (Math.abs(candidateKey.length - probe.length) > limit) continue;
    if (candidateKey[0] !== probe[0]) continue;
    const d = osaDistance(probe, candidateKey, limit);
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

/**
 * Last resort for multi-word names: every word matches exactly except one,
 * and that one sounds the same (Soundex, same first letter). "kyle hendrix"
 * finds "Kyle Hendricks"; "rupert reich" doesn't find "Robert Reich".
 */
function soundsLike(index: MatchIndex, key: string): MatchResult {
  const words = key.split(' ');
  if (words.length < 2) return { kind: 'miss' };
  const found = new Set<string>();
  for (const [name, ids] of Object.entries(index.exact)) {
    const other = name.split(' ');
    if (other.length !== words.length) continue;
    let differing = 0;
    let ok = true;
    for (let i = 0; i < words.length && ok; i++) {
      if (words[i] === other[i]) continue;
      differing += 1;
      const a = words[i]!;
      const b = other[i]!;
      ok = differing === 1 && a.length >= 4 && b.length >= 4 && a[0] === b[0] && soundex(a) === soundex(b);
    }
    if (ok && differing === 1) ids.forEach((id) => found.add(id));
  }
  // Answers opted out of typo tolerance are excluded here too.
  const allowed = new Set(index.fuzzyKeys.map(([, id]) => id));
  const hits = [...found].filter((id) => allowed.has(id));
  if (hits.length === 1) return { kind: 'match', answerId: hits[0]!, stage: 'sounds', distance: 0 };
  if (hits.length > 1) return { kind: 'ambiguous', candidates: hits.sort() };
  return { kind: 'miss' };
}

export function soundex(word: string): string {
  const codes: Record<string, string> = { b: '1', f: '1', p: '1', v: '1', c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2', d: '3', t: '3', l: '4', m: '5', n: '5', r: '6' };
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  let out = w[0]!.toUpperCase();
  let prev = codes[w[0]!] ?? '';
  for (const ch of w.slice(1)) {
    const c = codes[ch] ?? '';
    if (c && c !== prev) out += c;
    if (ch !== 'h' && ch !== 'w') prev = c;
    if (out.length === 4) break;
  }
  return out.padEnd(4, '0');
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
      if (ia === ib || ka[0] !== kb[0]) continue;
      const limit = fuzzyLimit(Math.min(ka.length, kb.length));
      if (limit === 0) continue;
      const d = osaDistance(ka, kb, limit);
      if (d > limit) continue;
      const pair = [ia, ib].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push({ a: ia, b: ib, keyA: ka, keyB: kb, distance: d });
    }
  }
  return out;
}
