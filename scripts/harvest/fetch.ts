/**
 * Fetching harvest sources (all public and keyless), with a cache in
 * content/harvest-cache/ so runs are repeatable and work offline.
 *
 * Cached text is what the pick rules read: wikitext for Wikipedia, the
 * markdown dialect from htmlToText for pages, and one name per line for
 * categories, SPARQL and the dictionary.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Harvest } from '../../src/content/schema';
import { fitsLetters } from '../../src/content/letters';
import { fnv1a } from '../../src/schedule/select';
import { htmlToText } from './extract';

const UA = 'DartillionContentBot/1.0 (open-source Dartmouth trivia game; keyless public APIs)';

export interface FetchOptions {
  cacheDir: string;
  offline: boolean;
  fetchImpl: typeof fetch;
  dictPath: string;
  letters?: string;
  minLength?: number;
}

export function cacheKey(spec: Harvest): string {
  // `intersect` joins the key only when set, so every existing rule keeps its cache file.
  const sig = JSON.stringify([spec.kind, spec.page, spec.url, spec.category, spec.depth, spec.query, spec.contains, spec.startsWith, spec.endsWith, ...(spec.intersect?.length ? [spec.intersect] : [])]);
  return `${spec.source}-${fnv1a(sig).toString(36)}.txt`;
}

async function get(url: string, f: typeof fetch, accept = 'application/json'): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await f(url, { headers: { 'User-Agent': UA, Accept: accept } });
    if (res.ok) return res;
    if (res.status !== 429 && res.status < 500) throw new Error(`${res.status} from ${url}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error(`kept failing: ${url}`);
}

/** A Wikipedia article's lead, after redirects; null for missing or disambiguation pages. */
export interface Summary {
  /** The article it landed on (after following a redirect). */
  title: string;
  extract: string;
}

/** Leads for several titles at once (cached in harvest-cache/summaries.json). */
export async function wikipediaSummaries(titles: readonly string[], o: Pick<FetchOptions, 'cacheDir' | 'offline' | 'fetchImpl'>): Promise<Record<string, Summary | null>> {
  const file = join(o.cacheDir, 'summaries.json');
  const cache = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, Summary | null>) : {};
  const wanted = [...new Set(titles.filter((t) => t && !/[|#]/.test(t)))];
  const missing = wanted.filter((t) => !(t in cache));
  if (missing.length && !o.offline) {
    try {
      for (let i = 0; i < missing.length; i += 20) {
        const batch = missing.slice(i, i + 20);
        const url = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|pageprops&exintro=1&explaintext=1&exsentences=2&exlimit=20&ppprop=disambiguation&redirects=1&titles=${encodeURIComponent(batch.join('|'))}&format=json&formatversion=2&origin=*`;
        const json = (await (await get(url, o.fetchImpl)).json()) as {
          query?: {
            normalized?: Array<{ from: string; to: string }>;
            redirects?: Array<{ from: string; to: string }>;
            pages?: Array<{ title: string; missing?: boolean; extract?: string; pageprops?: { disambiguation?: unknown } }>;
          };
        };
        const step = new Map<string, string>([...(json.query?.normalized ?? []), ...(json.query?.redirects ?? [])].map((r) => [r.from, r.to]));
        const pages = new Map((json.query?.pages ?? []).map((p) => [p.title, p]));
        for (const t of batch) {
          let at = t;
          for (let hops = 0; hops < 3 && step.has(at); hops++) at = step.get(at)!;
          const p = pages.get(at);
          cache[t] = p && !p.missing && p.extract && !(p.pageprops && 'disambiguation' in p.pageprops) ? { title: p.title, extract: p.extract } : null;
        }
        await pause(100);
      }
      mkdirSync(o.cacheDir, { recursive: true });
      writeFileSync(file, JSON.stringify(cache, null, 1));
    } catch {
      /* no summaries this run; the filler fact stays */
    }
  }
  return Object.fromEntries(wanted.map((t) => [t, cache[t] ?? null]));
}

/**
 * The first sentence of a lead, cleaned for the reveal: parentheticals
 * (pronunciations, dates, "or the Aires") removed, 10 to 220 characters.
 * Null when there is nothing usable ("may refer to", too long, too short).
 */
export function factSentence(extract: string): string | null {
  let text = extract.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) text = text.replace(/\s*\([^()]*\)/g, '');
  text = text.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim();
  if (/\bmay (also )?refer to\b|\bcan refer to\b/i.test(text)) return null;
  // First sentence: a period followed by a capital, not inside "St." or initials like "J. R.".
  const m = /^(.+?[a-z0-9”"')\]]{2}[.!?])(\s+[A-Z]|$)/.exec(text);
  const first = (m ? m[1]! : text).trim();
  return first.length >= 10 && first.length <= 220 ? first : null;
}

/** Article titles in a Wikipedia category (and its subcategories, to `depth`), up to 5,000. */
export async function categoryMembers(category: string, depth: number, f: typeof fetch): Promise<string[]> {
  const titles: string[] = [];
  const queue: Array<[string, number]> = [[category, 0]];
  const seen = new Set<string>();
  while (queue.length && titles.length < 5000) {
    const [cat, d] = queue.shift()!;
    if (seen.has(cat)) continue;
    seen.add(cat);
    let cont: string | undefined;
    do {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=categorymembers&cmtitle=${encodeURIComponent(`Category:${cat.replace(/^Category:/, '')}`)}&cmlimit=500&cmtype=page|subcat&format=json&formatversion=2&origin=*${cont ? `&cmcontinue=${encodeURIComponent(cont)}` : ''}`;
      const json = (await (await get(url, f)).json()) as { query?: { categorymembers?: Array<{ title: string; ns: number }> }; continue?: { cmcontinue?: string } };
      for (const m of json.query?.categorymembers ?? []) {
        if (m.ns === 0) titles.push(m.title);
        else if (m.ns === 14 && d < depth) queue.push([m.title, d + 1]);
      }
      cont = json.continue?.cmcontinue;
    } while (cont);
  }
  return titles;
}

/** Other names found for each title or label: { "Dartmouth Aires": ["The Aires", …] }. */
export type AliasMap = Record<string, string[]>;

/** Cached next to the source's text, as <key>.aliases.json. */
export function aliasFile(spec: Harvest, o: Pick<FetchOptions, 'cacheDir'>): string {
  return join(o.cacheDir, cacheKey(spec).replace(/\.txt$/, '.aliases.json'));
}

function readAliasFile(spec: Harvest, o: Pick<FetchOptions, 'cacheDir'>): AliasMap | null {
  const file = aliasFile(spec, o);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as AliasMap;
  } catch {
    return null;
  }
}

function writeAliasFile(spec: Harvest, o: Pick<FetchOptions, 'cacheDir'>, map: AliasMap): void {
  mkdirSync(o.cacheDir, { recursive: true });
  writeFileSync(aliasFile(spec, o), JSON.stringify(map, null, 1));
}

/** The most titles one source looks up; the rest keep the names they already have. */
export const ALIAS_LOOKUP_CAP = 2000;
/** At most this many redirects per article. */
export const MAX_REDIRECTS_PER_TITLE = 15;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wikipedia redirects for article titles: every page that points at the
 * article, in the main namespace only. Disambiguation pages are skipped,
 * because their redirects belong to many things. A title is never resolved
 * through its own redirect: "Smith" must not borrow another article's names.
 */
export async function wikipediaRedirects(titles: readonly string[], f: typeof fetch): Promise<AliasMap> {
  const found = new Map<string, Set<string>>();
  const unique = [...new Set(titles.filter((t) => t && !/[|#]/.test(t)))].slice(0, ALIAS_LOOKUP_CAP);
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    // rdshow=!fragment: skip redirects into one section of a page ("Dartmouth College#Athletics"),
    // which name a part of the article, not the article.
    const base = `https://en.wikipedia.org/w/api.php?action=query&prop=redirects|pageprops&ppprop=disambiguation&rdlimit=50&rdnamespace=0&rdshow=!fragment&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(batch.join('|'))}`;
    let cont: Record<string, string> = {};
    const normalized = new Map<string, string>();
    const redirects = new Map<string, Set<string>>();
    const skip = new Set<string>();
    for (let round = 0; round < 20; round++) {
      const url = base + Object.entries(cont).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
      const json = (await (await get(url, f)).json()) as {
        query?: {
          normalized?: Array<{ from: string; to: string }>;
          pages?: Array<{ title: string; redirects?: Array<{ title: string }>; pageprops?: { disambiguation?: unknown } }>;
        };
        continue?: Record<string, string>;
      };
      for (const n of json.query?.normalized ?? []) normalized.set(n.from, n.to);
      for (const p of json.query?.pages ?? []) {
        if (p.pageprops && 'disambiguation' in p.pageprops) skip.add(p.title);
        const set = redirects.get(p.title) ?? new Set<string>();
        for (const r of p.redirects ?? []) set.add(r.title);
        redirects.set(p.title, set);
      }
      if (!json.continue) break;
      cont = json.continue;
      await pause(100);
    }
    for (const t of batch) {
      const final = normalized.get(t) ?? t;
      if (skip.has(final)) continue;
      const set = redirects.get(final);
      // A page with dozens of redirects is usually a broad topic, not one thing; keep the first few.
      if (set?.size) found.set(t, new Set([...set].sort().slice(0, MAX_REDIRECTS_PER_TITLE)));
    }
    await pause(100);
  }
  return Object.fromEntries([...found].map(([k, v]) => [k, [...v].sort()]));
}

/** Wikidata alternative labels (English "also known as") for items, keyed by their label. */
export async function wikidataAltLabels(items: ReadonlyMap<string, string>, f: typeof fetch): Promise<AliasMap> {
  const out = new Map<string, Set<string>>();
  const ids = [...items.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const values = ids.slice(i, i + 100).map((q) => `wd:${q}`).join(' ');
    const query = `SELECT ?item ?alt WHERE { VALUES ?item { ${values} } ?item skos:altLabel ?alt . FILTER(LANG(?alt) = "en") }`;
    const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
    const json = (await (await get(url, f, 'application/sparql-results+json')).json()) as { results: { bindings: Array<Record<string, { value: string }>> } };
    for (const b of json.results.bindings) {
      const label = items.get(/Q\d+$/.exec(b.item?.value ?? '')?.[0] ?? '');
      if (!label || !b.alt?.value) continue;
      const set = out.get(label) ?? new Set<string>();
      set.add(b.alt.value);
      out.set(label, set);
    }
    await pause(100);
  }
  return Object.fromEntries([...out].map(([k, v]) => [k, [...v].sort()]));
}

export interface AliasResult {
  map: AliasMap;
  from: 'live' | 'cache' | 'none';
  warning?: string;
}

/**
 * Other names for the given answers' titles. Wikidata labels come with the
 * main query (see fetchSource); Wikipedia redirects are looked up here. Both
 * are cached in harvest-cache/, so --offline and nightly reruns reuse them.
 */
export async function fetchAliases(spec: Harvest, titles: readonly string[], o: FetchOptions): Promise<AliasResult> {
  if (!spec.aliases || !['wikipedia', 'category', 'sparql'].includes(spec.kind)) return { map: {}, from: 'none' };
  const cached = readAliasFile(spec, o);
  if (spec.kind === 'sparql' || o.offline) return { map: cached ?? {}, from: cached ? 'cache' : 'none' };
  // Nothing to look up (the source gave no answers this run): leave any cache alone.
  if (!titles.length) return { map: cached ?? {}, from: cached ? 'cache' : 'none' };
  try {
    const map = await wikipediaRedirects(titles, o.fetchImpl);
    writeAliasFile(spec, o, map);
    return { map, from: 'live' };
  } catch (e) {
    return { map: cached ?? {}, from: cached ? 'cache' : 'none', warning: `redirect lookup failed (${(e as Error).message.slice(0, 80)})${cached ? '; used the cached copy' : ''}` };
  }
}

async function live(spec: Harvest, o: FetchOptions, keepAliases?: (m: AliasMap) => void): Promise<string> {
  switch (spec.kind) {
    case 'wikipedia': {
      const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(spec.page ?? '')}&prop=wikitext&redirects=1&format=json&formatversion=2&origin=*`;
      const json = (await (await get(url, o.fetchImpl)).json()) as { parse?: { wikitext?: string }; error?: { info?: string } };
      if (!json.parse?.wikitext) throw new Error(json.error?.info ?? `no wikitext for ${spec.page}`);
      return json.parse.wikitext;
    }
    case 'category': {
      const titles = await categoryMembers(spec.category ?? '', spec.depth, o.fetchImpl);
      if (!spec.intersect?.length) return titles.join('\n');
      // Only names in every listed category: "Collegiate a cappella groups" ∩ "Dartmouth College student organizations".
      let keep = new Set(titles);
      for (const other of spec.intersect) {
        const members = new Set(await categoryMembers(other, 0, o.fetchImpl));
        keep = new Set([...keep].filter((t) => members.has(t)));
      }
      return [...keep].join('\n');
    }
    case 'sparql': {
      const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(spec.query ?? '')}`;
      const json = (await (await get(url, o.fetchImpl, 'application/sparql-results+json')).json()) as { results: { bindings: Array<Record<string, { value: string }>> } };
      // An optional ?fame column (e.g. wikibase:sitelinks) rides along after a tab
      // and becomes the rarity signal for prompts without a seed list.
      const items = new Map<string, string>();
      const lines = json.results.bindings
        .map((b) => {
          const label = (b.label ?? b.itemLabel ?? Object.entries(b).find(([k]) => /label$/i.test(k))?.[1])?.value ?? '';
          const qid = /Q\d+$/.exec(b.item?.value ?? '')?.[0];
          if (label && qid && !/^Q\d+$/.test(label)) items.set(qid, label);
          return label && b.fame?.value ? `${label}\t${b.fame.value}` : label;
        })
        .filter((v) => v && !/^Q\d+$/.test(v));
      if (spec.aliases && keepAliases && items.size) {
        // Alternative labels are a bonus: if they fail, the names still count.
        try {
          keepAliases(await wikidataAltLabels(items, o.fetchImpl));
        } catch {
          /* no aliases this run */
        }
      }
      return lines.join('\n');
    }
    case 'page': {
      const res = await get(spec.url ?? '', o.fetchImpl, 'text/html,application/xhtml+xml');
      return htmlToText(await res.text());
    }
    case 'dictionary':
      return dictionaryWords(spec, o).join('\n');
  }
}

/** Dictionary rules: letters (from the prompt), contains, startsWith, endsWith. */
export function dictionaryWords(spec: Harvest, o: Pick<FetchOptions, 'dictPath' | 'letters' | 'minLength'>): string[] {
  if (!existsSync(o.dictPath)) throw new Error(`dictionary not found at ${o.dictPath} (install hunspell-en-us or pass --dict)`);
  const words = new Set(
    readFileSync(o.dictPath, 'utf8')
      .split('\n')
      .slice(1)
      .map((l) => l.split('/')[0]!.trim())
      .filter((w) => /^[a-z]+$/.test(w)),
  );
  return [...words].filter(
    (w) =>
      w.length >= (o.minLength ?? 4) &&
      (!o.letters || (w !== o.letters && fitsLetters(w, o.letters))) &&
      (!spec.contains || (w.includes(spec.contains) && w !== spec.contains)) &&
      (!spec.startsWith || (w.startsWith(spec.startsWith) && w !== spec.startsWith)) &&
      (!spec.endsWith || (w.endsWith(spec.endsWith) && w !== spec.endsWith)),
  );
}

export interface Fetched {
  text: string;
  from: 'live' | 'cache';
  /** Set when a live copy looked broken and the cached one was used instead. */
  warning?: string;
}

/** A live copy this much smaller than the cached one is probably an error page, cookie wall or redesign. */
export const SHRINK_LIMIT = 0.25;

export async function fetchSource(spec: Harvest, o: FetchOptions): Promise<Fetched> {
  const file = join(o.cacheDir, cacheKey(spec));
  // The dictionary is a local file, so it needs no network even offline.
  if (!o.offline || spec.kind === 'dictionary') {
    try {
      let altLabels: AliasMap | undefined;
      const text = await live(spec, o, (m) => (altLabels = m));
      if (spec.kind !== 'dictionary' && existsSync(file)) {
        const cached = readFileSync(file, 'utf8');
        if (cached.length > 500 && text.length < cached.length * SHRINK_LIMIT) {
          return { text: cached, from: 'cache', warning: `live copy was ${text.length} chars vs ${cached.length} cached; kept the cache` };
        }
      }
      mkdirSync(o.cacheDir, { recursive: true });
      writeFileSync(file, text);
      if (altLabels) writeAliasFile(spec, o, altLabels);
      return { text, from: 'live' };
    } catch (e) {
      if (!existsSync(file)) throw e;
    }
  }
  if (!existsSync(file)) throw new Error(`not cached yet (${file}); run without --offline`);
  return { text: readFileSync(file, 'utf8'), from: 'cache' };
}
