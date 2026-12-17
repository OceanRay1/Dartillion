/**
 * Finding sources for a prompt from its text alone, so `content:new` needs
 * no hand-picked URLs. Three tiers, best first:
 *
 *   1. The shared library: entries whose topics, description or id share
 *      words with the prompt ("a cappella group" → wiki-aires, …). Entries
 *      whose cached copy is known to come back empty are skipped.
 *   2. Wikipedia categories found through search: search "Dartmouth <topic>",
 *      read the categories of the top hits, and use
 *        - a category naming both Dartmouth and the topic, or
 *        - an intersection: a topic category ∩ a Dartmouth category, e.g.
 *          "Collegiate a cappella groups" ∩ "Dartmouth College student
 *          organizations". Every member is in both, so it's trusted.
 *   2b. Wikidata: the topic as a class ("a cappella group") and its instances
 *       tied to Dartmouth (part of, affiliated with, educated at, …), used
 *       only when the class label is the topic and 3+ instances exist.
 *   3. Nothing found: say so (the prompt then needs a seed list).
 *
 * Search results are cached in harvest-cache/, so reruns and --offline are
 * repeatable. Nothing here decides what's an answer: the rules go through the
 * normal populate gate like any other.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeKey, stem } from '../../src/answers/normalize';
import { HarvestSchema, resolveHarvest, type Harvest, type HarvestRef, type LibraryEntry } from '../../src/content/schema';
import { fnv1a } from '../../src/schedule/select';
import { slugify } from '../../server/ai/slug';
import { cacheKey } from './fetch';
import { namesFrom } from './build';
import { cleanName } from './names';

/** Words that say nothing about the topic. */
const STOP = new Set([
  'name', 'a', 'an', 'the', 'of', 'at', 'in', 'on', 'or', 'and', 'to', 'for', 'by', 'with', 'from', 'any', 'one', 'some',
  'that', 'who', 'which', 'what', 'where', 'is', 'are', 'was', 'were', 'be', 'you', 'your', 'can', 'do', 'does', 'has',
  'dartmouth', 'college', 'campus', 'thing', 'something', 'someone', 'kind', 'type', 'past', 'present', 'both', 'count',
  'counts', 'other', 'its', 'it', 'this', 'there', 'near', 'around', 'within',
  'became', 'become', 'becomes', 'played', 'plays', 'lived', 'worked', 'works', 'made', 'known', 'famous', 'notable',
  'popular', 'good', 'best', 'well', 'went', 'go', 'used', 'still', 'ever', 'also', 'whose', 'new', 'state',
]);



/** The same idea, spelled the way library topics spell it. These count as the word itself. */
const SAME: Record<string, string[]> = {
  frat: ['greek'], fraternity: ['greek'], sorority: ['greek'],
  dorm: ['housing', 'residence'], residence: ['housing'],
  eat: ['food', 'dining'], restaurant: ['food', 'dining'], cafe: ['food', 'dining'], dining: ['food'],
  sport: ['athletics'], team: ['athletics'], varsity: ['athletics', 'sport'],
  building: ['buildings'], alum: ['alumni'], alumnus: ['alumni'], graduate: ['alumni'],
  professor: ['faculty'], teacher: ['faculty'], mountain: ['mountains'], peak: ['mountains', 'mountain'],
  trail: ['trails'], ski: ['skiing'], museum: ['museums'], town: ['towns'],
  hampshire: ['nh'], vermont: ['vt'], nh: ['hampshire'], vt: ['vermont'],
  newspaper: ['publication'], magazine: ['publication'],
};

/** Broader words that help find a source but don't prove it's on topic (a river is water, not a lake). */
const BROADER: Record<string, string[]> = {
  group: ['organization', 'club', 'society'], club: ['organization', 'group'],
  hall: ['building', 'housing'], hike: ['trails', 'outdoors'],
  lake: ['water'], pond: ['water'], river: ['water'], brook: ['water'], stream: ['water'],
  singing: ['music'], singer: ['music'], choir: ['music'], cappella: ['music'],
  newspaper: ['media'], magazine: ['media'],
};

/** Library words worth less than real topic words. */
const GENERIC = new Set(['organization', 'group', 'club', 'society', 'place', 'people', 'person', 'campus', 'building']);

/** Topic words, each mapped to the prompt word it came from (SAME words share it; BROADER ones are marked). */
export function topicConcepts(text: string, scope = ''): Map<string, string> {
  const words = normalizeKey(`${text} ${scope}`).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
  const out = new Map<string, string>();
  for (const w of words) {
    const origin = stem(w);
    if (!out.has(origin)) out.set(origin, origin);
    for (const x of SAME[w] ?? SAME[origin] ?? []) if (!out.has(stem(x))) out.set(stem(x), origin);
    for (const x of BROADER[w] ?? BROADER[origin] ?? []) if (!out.has(stem(x))) out.set(stem(x), `broader:${origin}`);
  }
  return out;
}

export function topicWords(text: string, scope = ''): string[] {
  return [...topicConcepts(text, scope).keys()];
}

const wordsIn = (s: string) => new Set(normalizeKey(s).split(' ').filter(Boolean).map(stem));

/** A rule as it is written in the YAML: only the fields that matter. */
export type WrittenRule = HarvestRef | (Partial<Harvest> & { source: string; kind: Harvest['kind'] });

export interface Discovered {
  rule: WrittenRule;
  /** Why it was picked, for the YAML comment and the console. */
  reason: string;
  score: number;
  /** Topic words this source matched (library matches). */
  hits?: string[];
}

export interface DiscoveryOptions {
  cacheDir: string;
  offline: boolean;
  fetchImpl: typeof fetch;
  /** Most library entries to use (default 4). */
  maxLibrary?: number;
}

/** Whether an entry's cached copy exists and yields no names (a dead category, an empty page). */
function knownEmpty(id: string, library: Record<string, LibraryEntry>, cacheDir: string): boolean {
  const spec = resolveHarvest({ use: id }, library);
  const file = join(cacheDir, cacheKey(spec));
  if (!existsSync(file)) return false;
  const names = namesFrom(spec, readFileSync(file, 'utf8')).map((l) => cleanName(l.split('\t')[0] ?? '', spec)).filter(Boolean);
  return names.length === 0;
}

/** Tier 1: library entries ranked by shared words with the prompt. */
export function matchLibrary(text: string, scope: string, library: Record<string, LibraryEntry>, o: Pick<DiscoveryOptions, 'cacheDir' | 'maxLibrary'>): { picked: Discovered[]; skipped: string[] } {
  const concepts = topicConcepts(text, scope);
  const topic = [...concepts.keys()];
  const scored: Discovered[] = [];
  const skipped: string[] = [];
  for (const [id, e] of Object.entries(library)) {
    const topics = new Set(e.topics.flatMap((t) => [...wordsIn(t)]));
    const about = wordsIn(e.about);
    const ids = wordsIn(id.replace(/-/g, ' '));
    let score = 0;
    const hits: string[] = [];
    for (const w of topic) {
      const weight = GENERIC.has(w) ? 1 : topics.has(w) ? 3 : about.has(w) ? 2 : ids.has(w) ? 1 : 0;
      if (GENERIC.has(w) && !(topics.has(w) || about.has(w))) continue;
      if (weight) {
        score += weight;
        hits.push(w);
      }
    }
    // Generic words alone ("group") never pick a source.
    if (score < 3 || hits.every((h) => GENERIC.has(h))) continue;
    if (knownEmpty(id, library, o.cacheDir)) {
      skipped.push(`${id} (its cached copy has no names)`);
      continue;
    }
    scored.push({ rule: { use: id }, reason: `library: ${hits.join(', ')}`, score, hits });
  }
  scored.sort((a, b) => b.score - a.score || String((a.rule as HarvestRef).use).localeCompare(String((b.rule as HarvestRef).use)));
  const best = scored[0];
  if (!best) return { picked: [], skipped };
  // Coverage: every source must match every distinctive prompt word the best one
  // matched (by the word or a synonym of it). "Senator" keeps the senators query
  // and drops all alumni; "covered bridge" drops all bridges; "Vermont" drops NH lakes.
  const origin = (w: string) => concepts.get(w) ?? w;
  const required = new Set((best.hits ?? []).filter((w) => !GENERIC.has(w)).map(origin).filter((r) => !r.startsWith('broader:')));
  const covers = (d: Discovered) => [...required].every((r) => d.hits!.some((w) => origin(w) === r));
  return { picked: scored.filter((d) => covers(d) && d.score >= best.score * 0.6).slice(0, o.maxLibrary ?? 4), skipped };
}

interface SearchCache {
  query: string;
  hits: Array<{ title: string; ns: number }>;
  categories: Record<string, string[]>;
}

/** The Wikipedia search and the hits' categories, live or from the cache. */
async function searchWikipedia(query: string, o: DiscoveryOptions): Promise<SearchCache | null> {
  const file = join(o.cacheDir, `discover-${fnv1a(query).toString(36)}.json`);
  const cached = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as SearchCache) : null;
  if (o.offline) return cached;
  try {
    const api = 'https://en.wikipedia.org/w/api.php';
    const s = (await (await o.fetchImpl(`${api}?action=query&list=search&srsearch=${encodeURIComponent(query)}&srnamespace=0|14&srlimit=12&format=json&formatversion=2&origin=*`)).json()) as {
      query?: { search?: Array<{ title: string; ns: number }> };
    };
    const hits = (s.query?.search ?? []).map((h) => ({ title: h.title, ns: h.ns }));
    const articles = hits.filter((h) => h.ns === 0).slice(0, 8).map((h) => h.title);
    const categories: Record<string, string[]> = {};
    if (articles.length) {
      const c = (await (await o.fetchImpl(`${api}?action=query&prop=categories&clshow=!hidden&cllimit=max&titles=${encodeURIComponent(articles.join('|'))}&format=json&formatversion=2&origin=*`)).json()) as {
        query?: { pages?: Array<{ title: string; categories?: Array<{ title: string }> }> };
      };
      for (const p of c.query?.pages ?? []) categories[p.title] = (p.categories ?? []).map((x) => x.title.replace(/^Category:/, ''));
    }
    const result = { query, hits, categories };
    mkdirSync(o.cacheDir, { recursive: true });
    writeFileSync(file, JSON.stringify(result, null, 1));
    return result;
  } catch {
    return cached;
  }
}

const isDartmouth = (title: string) => /\bdartmouth\b/i.test(title);
/** Categories that describe the article's era or form, not what it is. */
const BOOKKEEPING = /\b(established|founded|disestablished|births|deaths|people from|articles?|stubs?|wikipedia|webarchive|cs1|use mdy|living people|by year)\b|\b\d{3,4}s?\b/i;

/** Tier 2: categories from a Wikipedia search, as category or intersection rules. */
export async function searchCategories(text: string, scope: string, o: DiscoveryOptions): Promise<{ picked: Discovered[]; note?: string }> {
  const topic = topicWords(text, scope).filter((w) => !GENERIC.has(w));
  if (!topic.length) return { picked: [], note: 'no topic words to search for' };
  const query = `Dartmouth ${normalizeKey(text).split(' ').filter((w) => !STOP.has(w)).join(' ')}`;
  const found = await searchWikipedia(query, o);
  if (!found) return { picked: [], note: o.offline ? `no cached search for "${query}" (run without --offline)` : `Wikipedia search for "${query}" failed` };

  const onTopic = (c: string) => [...wordsIn(c)].some((w) => topic.includes(w));
  const count = new Map<string, number>();
  for (const cats of Object.values(found.categories)) for (const c of cats) if (!BOOKKEEPING.test(c)) count.set(c, (count.get(c) ?? 0) + 1);
  for (const h of found.hits) if (h.ns === 14) {
    const c = h.title.replace(/^Category:/, '');
    if (!BOOKKEEPING.test(c)) count.set(c, (count.get(c) ?? 0) + 2);
  }
  const ranked = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const picked: Discovered[] = [];
  const both = ranked.filter(([c]) => isDartmouth(c) && onTopic(c));
  for (const [c, n] of both.slice(0, 2)) {
    picked.push({ rule: { source: `wiki-cat-${slugify(c)}`.slice(0, 60), kind: 'category', category: c, aliases: true }, reason: `search: Dartmouth + topic category (${n} hits)`, score: 10 + n });
  }
  if (!both.length) {
    const topicCat = ranked.find(([c]) => !isDartmouth(c) && onTopic(c));
    const dartCat = ranked.find(([c]) => isDartmouth(c));
    if (topicCat && dartCat && topicCat[1] >= 2 && dartCat[1] >= 2) {
      picked.push({
        rule: { source: `wiki-cat-${slugify(`${topicCat[0]} ${dartCat[0]}`)}`.slice(0, 60), kind: 'category', category: topicCat[0], intersect: [dartCat[0]], aliases: true },
        reason: `search: "${topicCat[0]}" ∩ "${dartCat[0]}" (${Math.min(topicCat[1], dartCat[1])}+ hits in both)`,
        score: 8,
      });
    }
  }
  return { picked, ...(picked.length ? {} : { note: `search for "${query}" found no Dartmouth + topic category` }) };
}

/** Dartmouth College on Wikidata. */
export const DARTMOUTH_QID = 'Q49116';
/** Ways an item can belong to Dartmouth: part of, parent org, affiliation, owner, operator, member of, educated at, employer. */
const TIES = 'wdt:P361|wdt:P749|wdt:P1416|wdt:P127|wdt:P137|wdt:P463|wdt:P69|wdt:P108';

/** "Name a Dartmouth a cappella group near Hanover" → "a cappella group". */
export function topicPhrase(text: string): string {
  return text
    .replace(/^\s*name\s+(?:(?:an|a|the|some|any)\b\s*)?/i, '')
    .replace(/\bdartmouth(['’]s)?\b|\bcollege\b/gi, ' ')
    .replace(/\s+(near|in|at|on|within|around|from|that|who|which)\b.*$/i, '')
    .replace(/[^\p{L}\p{N}\s'’-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wikidataQuery(classId: string, count = false): string {
  const body = `?item wdt:P31/wdt:P279* wd:${classId} . ?item ${TIES} wd:${DARTMOUTH_QID} .`;
  return count
    ? `SELECT (COUNT(DISTINCT ?item) AS ?n) WHERE { ${body} }`
    : `SELECT DISTINCT ?item ?label ?fame WHERE { ${body} ?item rdfs:label ?label . FILTER(LANG(?label) = "en") OPTIONAL { ?item wikibase:sitelinks ?fame . } } LIMIT 3000`;
}

interface WikidataCache {
  phrase: string;
  candidates: Array<{ id: string; label: string; n: number }>;
}

/**
 * Tier 2b: the topic as a Wikidata class ("a cappella group"), and its
 * instances tied to Dartmouth. Only a class whose label is the topic itself,
 * and only when at least 3 instances exist, so a near-miss class never adds
 * a pile of wrong answers.
 */
export async function searchWikidata(text: string, o: DiscoveryOptions): Promise<{ picked: Discovered[]; note?: string }> {
  const phrase = topicPhrase(text);
  if (!phrase) return { picked: [] };
  const file = join(o.cacheDir, `discover-wd-${fnv1a(phrase).toString(36)}.json`);
  let found: WikidataCache | null = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as WikidataCache) : null;
  if (!found && !o.offline) {
    try {
      const s = (await (await o.fetchImpl(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(phrase)}&language=en&type=item&limit=5&format=json&origin=*`)).json()) as { search?: Array<{ id: string; label?: string }> };
      const want = [...wordsIn(phrase)].sort().join(' ');
      const classes = (s.search ?? []).filter((c) => c.label && [...wordsIn(c.label)].sort().join(' ') === want).slice(0, 3);
      const candidates: WikidataCache['candidates'] = [];
      for (const c of classes) {
        const q = (await (await o.fetchImpl(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(wikidataQuery(c.id, true))}`)).json()) as { results: { bindings: Array<{ n?: { value: string } }> } };
        candidates.push({ id: c.id, label: c.label!, n: Number(q.results.bindings[0]?.n?.value ?? 0) });
      }
      found = { phrase, candidates };
      mkdirSync(o.cacheDir, { recursive: true });
      writeFileSync(file, JSON.stringify(found, null, 1));
    } catch {
      return { picked: [], note: `Wikidata search for "${phrase}" failed` };
    }
  }
  if (!found) return { picked: [], note: `no cached Wikidata search for "${phrase}" (run without --offline)` };
  const best = found.candidates.find((c) => c.n >= 3);
  if (!best) return { picked: [], note: `Wikidata has no class "${phrase}" with 3+ Dartmouth items` };
  return {
    picked: [{
      rule: { source: `wd-auto-${slugify(best.label)}`.slice(0, 60), kind: 'sparql', query: wikidataQuery(best.id), aliases: true },
      reason: `wikidata: ${best.n} "${best.label}" (${best.id}) tied to Dartmouth`,
      score: 9,
    }],
  };
}

export interface DiscoveryResult {
  rules: Array<Harvest | HarvestRef>;
  lines: string[];
  notes: string[];
}

/** All tiers. `--use` ids, if any, come first and are never dropped. */
export async function discoverSources(text: string, scope: string, library: Record<string, LibraryEntry>, o: DiscoveryOptions, use: string[] = []): Promise<DiscoveryResult> {
  const notes: string[] = [];
  const lib = matchLibrary(text, scope, library, o);
  notes.push(...lib.skipped.map((s) => `skipped ${s}`));
  const wiki = await searchCategories(text, scope, o);
  if (wiki.note) notes.push(wiki.note);
  const wd = await searchWikidata(text, o);
  if (wd.note) notes.push(wd.note);
  const chosen: Discovered[] = [
    ...use.map((id) => ({ rule: { use: id } as HarvestRef, reason: 'asked for with --use', score: 99 })),
    ...wiki.picked,
    ...wd.picked,
    ...lib.picked.filter((p) => !use.includes(String((p.rule as HarvestRef).use))),
  ];
  if (!chosen.length) notes.push('no sources found: add a seed list, or pick sources with --use (npm run content:library -- --search <word>)');
  const written = chosen.map((c) => ({ ...c.rule, found: c.reason }) as WrittenRule);
  const rules = written.map((w) => ('use' in w && w.use ? (w as HarvestRef) : HarvestSchema.parse(w)));
  return { rules, lines: written.map(ruleLine), notes };
}

/** One rule as a YAML flow mapping on one line. */
export function ruleLine(rule: WrittenRule): string {
  const parts = Object.entries(rule)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)}`);
  return `  - { ${parts.join(', ')} }`;
}

/** Writes discovered rules over an empty `harvest: []` in a prompt file. False if the file has no empty harvest. */
export function writeHarvest(file: string, lines: string[]): boolean {
  const text = readFileSync(file, 'utf8');
  if (!/^harvest:\s*\[\]\s*$/m.test(text) || !lines.length) return false;
  writeFileSync(file, text.replace(/^harvest:\s*\[\]\s*$/m, `harvest:\n${lines.join('\n')}`));
  return true;
}
