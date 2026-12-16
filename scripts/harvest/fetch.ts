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
  const sig = JSON.stringify([spec.kind, spec.page, spec.url, spec.category, spec.depth, spec.query, spec.contains, spec.startsWith, spec.endsWith]);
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

async function live(spec: Harvest, o: FetchOptions): Promise<string> {
  switch (spec.kind) {
    case 'wikipedia': {
      const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(spec.page ?? '')}&prop=wikitext&redirects=1&format=json&formatversion=2&origin=*`;
      const json = (await (await get(url, o.fetchImpl)).json()) as { parse?: { wikitext?: string }; error?: { info?: string } };
      if (!json.parse?.wikitext) throw new Error(json.error?.info ?? `no wikitext for ${spec.page}`);
      return json.parse.wikitext;
    }
    case 'category': {
      const titles: string[] = [];
      const queue: Array<[string, number]> = [[spec.category ?? '', 0]];
      const seen = new Set<string>();
      while (queue.length && titles.length < 5000) {
        const [cat, depth] = queue.shift()!;
        if (seen.has(cat)) continue;
        seen.add(cat);
        let cont: string | undefined;
        do {
          const url = `https://en.wikipedia.org/w/api.php?action=query&list=categorymembers&cmtitle=${encodeURIComponent(`Category:${cat.replace(/^Category:/, '')}`)}&cmlimit=500&cmtype=page|subcat&format=json&formatversion=2&origin=*${cont ? `&cmcontinue=${encodeURIComponent(cont)}` : ''}`;
          const json = (await (await get(url, o.fetchImpl)).json()) as { query?: { categorymembers?: Array<{ title: string; ns: number }> }; continue?: { cmcontinue?: string } };
          for (const m of json.query?.categorymembers ?? []) {
            if (m.ns === 0) titles.push(m.title);
            else if (m.ns === 14 && depth < spec.depth) queue.push([m.title, depth + 1]);
          }
          cont = json.continue?.cmcontinue;
        } while (cont);
      }
      return titles.join('\n');
    }
    case 'sparql': {
      const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(spec.query ?? '')}`;
      const json = (await (await get(url, o.fetchImpl, 'application/sparql-results+json')).json()) as { results: { bindings: Array<Record<string, { value: string }>> } };
      // An optional ?fame column (e.g. wikibase:sitelinks) rides along after a tab
      // and becomes the rarity signal for prompts without a seed list.
      return json.results.bindings
        .map((b) => {
          const label = (b.label ?? b.itemLabel ?? Object.entries(b).find(([k]) => /label$/i.test(k))?.[1])?.value ?? '';
          return label && b.fame?.value ? `${label}\t${b.fame.value}` : label;
        })
        .filter((v) => v && !/^Q\d+$/.test(v))
        .join('\n');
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
      const text = await live(spec, o);
      if (spec.kind !== 'dictionary' && existsSync(file)) {
        const cached = readFileSync(file, 'utf8');
        if (cached.length > 500 && text.length < cached.length * SHRINK_LIMIT) {
          return { text: cached, from: 'cache', warning: `live copy was ${text.length} chars vs ${cached.length} cached; kept the cache` };
        }
      }
      mkdirSync(o.cacheDir, { recursive: true });
      writeFileSync(file, text);
      return { text, from: 'live' };
    } catch (e) {
      if (!existsSync(file)) throw e;
    }
  }
  if (!existsSync(file)) throw new Error(`not cached yet (${file}); run without --offline`);
  return { text: readFileSync(file, 'utf8'), from: 'cache' };
}
