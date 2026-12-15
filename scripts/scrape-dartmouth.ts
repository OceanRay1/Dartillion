/**
 * Free, keyless answer seeding from Wikipedia and Wikidata.
 *
 *   npm run content:scrape                  all sources, live
 *   npm run content:scrape -- --only list   one source: list | category | wikidata | places
 *   npm run content:scrape -- --input scripts/data/wikipedia-alumni-2026-12-15.tsv
 *                                           offline: a saved copy of the alumni list
 *   npm run content:scrape -- --dry         print what would be added
 *
 * Like scripts/letters-from-dictionary.ts, it appends to the existing prompt
 * YAML and sources.yaml. Names already accepted by a prompt (any spelling
 * the matcher already takes) are skipped, so reruns only add new answers.
 * Everything added is `verification: needs_check` (Wikipedia is a tertiary
 * source) and runs through the normal content lint.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { buildIndex, matchInput, type MatchIndex } from '../src/answers/matcher';
import { normalizeKey } from '../src/answers/normalize';
import { PromptSchema, type Prompt } from '../src/content/schema';
import type { SignalId } from '../src/rarity/rubric';
import { slugify } from '../server/ai/slug';
import { CONTENT_DIR } from './_shared';

const UA = 'DartilionContentBot/1.0 (open-source Dartmouth trivia game; keyless public APIs)';

/** One candidate answer from a public source. */
export interface Found {
  name: string;
  /** Class year, if known. */
  year?: number;
  /** Wikipedia language editions (Wikidata sitelinks), a fame proxy. */
  sitelinks?: number;
  source: SourceKey;
}

export type SourceKey = 'list' | 'category' | 'wikidata' | 'places';

export const SOURCES: Record<SourceKey, { id: string; title: string; publisher: string; url: string; prompt: string }> = {
  list: { id: 'wiki-alumni-list', title: 'List of Dartmouth College alumni', publisher: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/List_of_Dartmouth_College_alumni', prompt: 'PEOP-0001' },
  category: { id: 'wiki-alumni-category', title: 'Category: Dartmouth College alumni', publisher: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Category:Dartmouth_College_alumni', prompt: 'PEOP-0001' },
  wikidata: { id: 'wikidata-dartmouth-alumni', title: 'Wikidata: people educated at Dartmouth College', publisher: 'Wikidata', url: 'https://query.wikidata.org/', prompt: 'PEOP-0001' },
  places: { id: 'wikidata-upper-valley-places', title: 'Wikidata: settlements within 35 km of Hanover, NH', publisher: 'Wikidata', url: 'https://query.wikidata.org/', prompt: 'UV-0001' },
};

// ---------- Parsing (pure, unit-tested) ----------

/** Rows of the alumni list's wikitext tables, stopping before the fictional characters. */
export function parseAlumniWikitext(wikitext: string): Found[] {
  const out: Found[] = [];
  const body = wikitext.split(/\n==+\s*Fictional[^=]*==+/i)[0] ?? '';
  for (const row of body.split(/\n\|-/)) {
    const cells = row
      .split('\n')
      .filter((l) => l.startsWith('|') && !l.startsWith('|}') && !l.startsWith('|+'))
      .join('\n')
      .replace(/^\|/, '')
      .split(/\|\||\n\|/)
      .map((c) => c.trim());
    if (cells.length < 2) continue;
    const name = cellName(cells[0]!);
    if (!name) continue;
    const year = /\b(1[7-9]\d\d|20\d\d)\b/.exec(cells[1] ?? '')?.[1];
    out.push({ name, ...(year ? { year: Number(year) } : {}), source: 'list' });
  }
  return out;
}

function cellName(cell: string): string | null {
  // {{sortname|First|Last|optional link}}
  const sort = /\{\{\s*sortname\s*\|([^|}]+)\|([^|}]+)/i.exec(cell);
  if (sort) return `${sort[1]!.trim()} ${sort[2]!.trim()}`;
  // [[Target|Label]] or [[Target]]
  const link = /\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]/.exec(cell);
  if (link) return cleanTitle(link[2] ?? link[1]!);
  return null;
}

/** "John Smith (politician)" → "John Smith". */
export function cleanTitle(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** One line per person in the saved TSV snapshot: name, year, section. */
export function parseSnapshotTsv(text: string): Found[] {
  return text
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => l.split('\t'))
    .filter(([, , section]) => !/fiction/i.test(section ?? ''))
    .map(([name, year]) => ({ name: cleanTitle(name!), ...(/^\d{4}$/.test(year ?? '') ? { year: Number(year) } : {}), source: 'list' as const }));
}

interface SparqlJson {
  results: { bindings: Array<Record<string, { value: string } | undefined>> };
}

export function parseSparql(json: SparqlJson, source: 'wikidata' | 'places'): Found[] {
  return json.results.bindings
    .map((b) => ({ name: b.label?.value ?? '', sitelinks: Number(b.links?.value ?? 0) }))
    // Unlabeled items come back as their Q-id; skip them.
    .filter((r) => r.name && !/^Q\d+$/.test(r.name))
    .map((r) => ({ name: cleanTitle(r.name), sitelinks: r.sitelinks, source }));
}

export function parseCategory(json: { query?: { categorymembers?: Array<{ title: string; ns: number }> } }): Found[] {
  return (json.query?.categorymembers ?? [])
    .filter((m) => m.ns === 0 && !/^List of /.test(m.title))
    .map((m) => ({ name: cleanTitle(m.title), source: 'category' as const }));
}

// ---------- From a found name to a YAML answer ----------

/** Common English first-name pairs, both directions. */
const NICKNAMES: Array<[string, string[]]> = [
  ['Timothy', ['Tim']], ['Jeffrey', ['Jeff']], ['Robert', ['Bob', 'Rob']], ['William', ['Bill', 'Will']],
  ['Michael', ['Mike']], ['James', ['Jim']], ['Thomas', ['Tom']], ['Richard', ['Dick', 'Rich']],
  ['Edward', ['Ed']], ['Daniel', ['Dan']], ['David', ['Dave']], ['Joseph', ['Joe']], ['Charles', ['Chuck', 'Charlie']],
  ['Christopher', ['Chris']], ['Steven', ['Steve']], ['Stephen', ['Steve']], ['Benjamin', ['Ben']], ['Samuel', ['Sam']],
  ['Peter', ['Pete']], ['Matthew', ['Matt']], ['Anthony', ['Tony']], ['Kenneth', ['Ken']], ['Ronald', ['Ron']],
  ['Donald', ['Don']], ['Gregory', ['Greg']], ['Nicholas', ['Nick']], ['Andrew', ['Andy']], ['Douglas', ['Doug']],
  ['Frederick', ['Fred']], ['Lawrence', ['Larry']], ['Patrick', ['Pat']], ['Alexander', ['Alex']], ['Jonathan', ['Jon']],
  ['Elizabeth', ['Liz']], ['Katherine', ['Kate', 'Katie']], ['Susan', ['Sue']], ['Jennifer', ['Jen']], ['Joshua', ['Josh']],
];

function nicknameSwaps(first: string): string[] {
  const out: string[] = [];
  for (const [formal, shorts] of NICKNAMES) {
    if (first === formal) out.push(...shorts);
    if (shorts.includes(first)) out.push(formal);
  }
  return out;
}

/** Alternate spellings a player is likely to type: drop middle names and initials, suffixes, nicknames. */
export function personAliases(name: string): string[] {
  const parts = name.replace(/,?\s+(Jr\.?|Sr\.?|II|III|IV)$/i, '').split(/\s+/);
  const out = new Set<string>();
  const base = parts.join(' ');
  if (base !== name) out.add(base);
  if (parts.length > 2) out.add(`${parts[0]} ${parts[parts.length - 1]}`);
  const last = parts[parts.length - 1]!;
  if (parts.length >= 2) for (const nick of nicknameSwaps(parts[0]!)) out.add(`${nick} ${last}`);
  // Never shorten to an initial ("T. Rodgers"): too loose to be a real answer.
  return [...out].filter((a) => a.split(' ').length >= 2 && !/^[A-Za-z]\.?$/.test(a.split(' ')[0]!));
}

/**
 * Rarity from data, not guesses. With Wikidata sitelinks: 60+ editions is
 * famous, 25+ is known, fewer is niche. With only a class year: modern
 * alumni are "known outside", pre-1950 ones are also archival.
 */
export function rarityFor(f: Found): { signals: SignalId[]; note: string } {
  if (f.source === 'places') {
    return (f.sitelinks ?? 0) >= 30
      ? { signals: ['regional'], note: `Wikidata place, ${f.sitelinks} Wikipedia editions.` }
      : { signals: ['regional', 'niche'], note: `Wikidata place, ${f.sitelinks ?? 0} Wikipedia editions.` };
  }
  if (f.sitelinks !== undefined) {
    if (f.sitelinks >= 60) return { signals: ['famous_outside'], note: `${f.sitelinks} Wikipedia editions.` };
    if (f.sitelinks >= 25) return { signals: ['known_outside'], note: `${f.sitelinks} Wikipedia editions.` };
    return { signals: ['niche'], note: `${f.sitelinks} Wikipedia editions.` };
  }
  if (f.year && f.year >= 1950) return { signals: ['known_outside'], note: `Class of ${f.year}.` };
  return { signals: ['known_outside', 'archival'], note: f.year ? `Class of ${f.year}.` : 'Listed alumnus.' };
}

function indexOf(prompt: Prompt): MatchIndex {
  return buildIndex(prompt.answers.map((a) => ({ id: a.id, names: [a.canonical, ...a.aliases], exactOnly: a.exactOnly })), { fuzzy: false }).index;
}

/**
 * The YAML lines to append for one prompt. Skips anything the prompt already
 * accepts exactly (under any alias), anything in notAnswers, and duplicates.
 * When two sources find the same name, the one with fame data wins.
 */
export function planAppend(prompt: Prompt, found: Found[]): { lines: string[]; added: string[] } {
  const known = indexOf(prompt);
  const blocked = new Set(prompt.notAnswers.map((n) => normalizeKey(n)));
  const ids = new Set(prompt.answers.map((a) => a.id));
  const best = new Map<string, Found>();
  for (const f of found) {
    const key = normalizeKey(f.name);
    if (key.split(' ').length < 2 && f.source !== 'places') continue; // single names are too ambiguous for people
    const prev = best.get(key);
    if (!prev || (f.sitelinks !== undefined && prev.sitelinks === undefined)) best.set(key, { ...prev, ...f, year: f.year ?? prev?.year });
  }
  const lines: string[] = [];
  const added: string[] = [];
  // Exact names win: an alias is dropped if it is someone else's actual name.
  const canonicalKeys = new Set(best.keys());
  const claimed = new Set<string>();
  for (const [, f] of [...best.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const key = normalizeKey(f.name);
    if (blocked.has(key) || claimed.has(key) || matchInput(known, key).kind !== 'miss') continue;
    const aliases = (f.source === 'places' ? [] : personAliases(f.name)).filter((a) => {
      const k = normalizeKey(a);
      return k !== key && !canonicalKeys.has(k) && !claimed.has(k) && !blocked.has(k) && matchInput(known, k).kind === 'miss';
    });
    const names = [f.name, ...aliases];
    names.forEach((n) => claimed.add(normalizeKey(n)));
    let id = slugify(f.name) || 'answer';
    for (let n = 2; ids.has(id); n++) id = `${slugify(f.name)}-${n}`;
    ids.add(id);
    const { signals, note } = rarityFor(f);
    const q = (s: string) => JSON.stringify(s);
    lines.push(`  - { id: ${id}, canonical: ${q(f.name)}, aliases: [${names.slice(1).map(q).join(', ')}], sources: [${SOURCES[f.source].id}], verification: needs_check, signals: [${signals.join(', ')}], note: ${q(note)} }`);
    added.push(f.name);
  }
  return { lines, added };
}

// ---------- Live fetching (keyless) ----------

async function getJson(url: string, fetchImpl: typeof fetch, accept = 'application/json'): Promise<unknown> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: accept } });
    if (res.ok) return res.json();
    if (res.status !== 429 && res.status < 500) throw new Error(`${url} → ${res.status}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error(`${url} kept failing`);
}

export async function fetchList(fetchImpl: typeof fetch): Promise<Found[]> {
  const url = 'https://en.wikipedia.org/w/api.php?action=parse&page=List_of_Dartmouth_College_alumni&prop=wikitext&format=json&formatversion=2';
  const json = (await getJson(url, fetchImpl)) as { parse?: { wikitext?: string } };
  return parseAlumniWikitext(json.parse?.wikitext ?? '');
}

export async function fetchCategory(fetchImpl: typeof fetch, maxPages = 20): Promise<Found[]> {
  const out: Found[] = [];
  let cont: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=categorymembers&cmtitle=Category:Dartmouth_College_alumni&cmlimit=500&cmtype=page&format=json&formatversion=2${cont ? `&cmcontinue=${encodeURIComponent(cont)}` : ''}`;
    const json = (await getJson(url, fetchImpl)) as { query?: { categorymembers?: Array<{ title: string; ns: number }> }; continue?: { cmcontinue?: string } };
    out.push(...parseCategory(json));
    cont = json.continue?.cmcontinue;
    if (!cont) break;
  }
  return out;
}

const SPARQL_PEOPLE = `SELECT ?p ?label ?links WHERE {
  ?college rdfs:label "Dartmouth College"@en .
  ?p wdt:P69 ?college ; wdt:P31 wd:Q5 ; wikibase:sitelinks ?links ; rdfs:label ?label .
  FILTER(LANG(?label) = "en")
}`;

// Hanover, NH. Human settlements (Q486972 and subclasses) within 35 km.
const SPARQL_PLACES = `SELECT DISTINCT ?place ?label ?links WHERE {
  SERVICE wikibase:around { ?place wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(-72.2896 43.7022)"^^geo:wktLiteral ; wikibase:radius "35" . }
  ?place wdt:P31/wdt:P279* wd:Q486972 ; wikibase:sitelinks ?links ; rdfs:label ?label .
  FILTER(LANG(?label) = "en")
}`;

export async function fetchSparql(fetchImpl: typeof fetch, which: 'wikidata' | 'places'): Promise<Found[]> {
  const query = which === 'wikidata' ? SPARQL_PEOPLE : SPARQL_PLACES;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  return parseSparql((await getJson(url, fetchImpl, 'application/sparql-results+json')) as SparqlJson, which);
}

// ---------- Writing ----------

function ensureSourceEntries(contentDir: string, keys: SourceKey[], today: string): void {
  const path = join(contentDir, 'sources.yaml');
  const existing = parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  for (const k of keys) {
    const s = SOURCES[k];
    if (existing[s.id]) continue;
    appendFileSync(path, `\n${s.id}:\n  title: ${JSON.stringify(s.title)}\n  publisher: ${s.publisher}\n  url: ${s.url}\n  accessed: ${today}\n  reliability: tertiary\n`);
  }
}

export async function scrape(opts: { only?: SourceKey[]; input?: string; dry?: boolean; today: string; fetchImpl?: typeof fetch; log?: (s: string) => void; contentDir?: string }): Promise<Record<string, string[]>> {
  const contentDir = opts.contentDir ?? CONTENT_DIR;
  const log = opts.log ?? console.log;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const found: Found[] = [];
  if (opts.input) {
    found.push(...parseSnapshotTsv(readFileSync(opts.input, 'utf8')));
    log(`snapshot ${opts.input}: ${found.length} names`);
  } else {
    const want = opts.only ?? (['list', 'category', 'wikidata', 'places'] as SourceKey[]);
    for (const k of want) {
      try {
        const got = k === 'list' ? await fetchList(fetchImpl) : k === 'category' ? await fetchCategory(fetchImpl) : await fetchSparql(fetchImpl, k);
        log(`${k}: ${got.length} names`);
        found.push(...got);
      } catch (e) {
        log(`${k}: failed (${(e as Error).message}); skipping`);
      }
    }
  }
  const byPrompt = new Map<string, Found[]>();
  for (const f of found) {
    const id = SOURCES[f.source].prompt;
    byPrompt.set(id, [...(byPrompt.get(id) ?? []), f]);
  }
  const result: Record<string, string[]> = {};
  const usedSources = new Set<SourceKey>();
  for (const [promptId, list] of byPrompt) {
    const file = join(contentDir, 'prompts', `${promptId}.yaml`);
    const prompt = PromptSchema.parse(parse(readFileSync(file, 'utf8')));
    const { lines, added } = planAppend(prompt, list);
    result[promptId] = added;
    if (!lines.length) continue;
    list.forEach((f) => usedSources.add(f.source));
    if (opts.dry) log(lines.join('\n'));
    else appendFileSync(file, `\n  # Imported by scripts/scrape-dartmouth.ts on ${opts.today} (Wikipedia/Wikidata; review before verifying).\n${lines.join('\n')}\n`);
    log(`${promptId}: +${added.length} answers${opts.dry ? ' (dry run)' : ''}`);
  }
  if (!opts.dry) ensureSourceEntries(contentDir, [...usedSources], opts.today);
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (n: string) => {
    const i = process.argv.indexOf(`--${n}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const only = arg('only')?.split(',') as SourceKey[] | undefined;
  await scrape({
    ...(only ? { only } : {}),
    ...(arg('input') ? { input: arg('input')! } : {}),
    dry: process.argv.includes('--dry'),
    today: new Date().toISOString().slice(0, 10),
  });
}
