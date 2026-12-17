/**
 * Citations for harvest sources. Every source a prompt uses needs an entry in
 * content/sources.yaml; this adds the missing ones so nobody writes them by hand.
 *
 * Where the citation comes from, in order:
 *   1. the library entry's own `citation:` (title, publisher, url, reliability)
 *   2. worked out from the rule: the Wikipedia page or category, Wikidata,
 *      the dictionary, or the page's own URL
 * Reliability for web pages is guessed from the site (Dartmouth and town sites
 * are primary, The Dartmouth is student press, anything else secondary).
 * Added entries are marked with a comment so a person can check them.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import type { ContentBundle, Harvest, HarvestRef, Source } from '../../src/content/schema';
import { resolveHarvest } from '../../src/content/schema';

const wiki = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2C/g, ',')}`;

export function guessReliability(host: string): Source['reliability'] {
  if (/(^|\.)dartmouth\.edu$|dartmouthsports\.com$|hanovernh\.org$|\.gov$/.test(host)) return 'primary';
  if (/thedartmouth\.com$/.test(host)) return 'student_press';
  return 'secondary';
}

/** A citation worked out from the harvest rule alone. */
export function synthesizeCitation(spec: Harvest, today: string): Source | null {
  switch (spec.kind) {
    case 'wikipedia':
      return spec.page ? { title: `${spec.page} (Wikipedia)`, publisher: 'Wikipedia', url: wiki(spec.page), accessed: today, reliability: 'tertiary' } : null;
    case 'category': {
      const cat = (spec.category ?? '').replace(/^Category:/, '');
      const also = (spec.intersect ?? []).map((c) => c.replace(/^Category:/, ''));
      const title = also.length ? `Wikipedia categories: ${[cat, ...also].join(' ∩ ')}` : `Wikipedia category: ${cat}`;
      return cat ? { title, publisher: 'Wikipedia', url: wiki(`Category:${cat}`), accessed: today, reliability: 'tertiary' } : null;
    }
    case 'sparql':
      return { title: `Wikidata query: ${spec.source}`, publisher: 'Wikidata', url: 'https://query.wikidata.org/', accessed: today, reliability: 'tertiary' };
    case 'dictionary':
      return { title: 'Hunspell en_US dictionary (SCOWL word lists)', publisher: 'SCOWL / Hunspell', url: 'http://wordlist.aspell.net/', accessed: today, reliability: 'secondary' };
    case 'page': {
      if (!spec.url) return null;
      let host: string;
      try {
        host = new URL(spec.url).hostname.replace(/^www\./, '');
      } catch {
        return null;
      }
      const osm = /overpass/.test(host);
      return {
        title: osm ? `OpenStreetMap: ${spec.source}` : `${host} page`,
        publisher: osm ? 'OpenStreetMap contributors' : host,
        url: spec.url,
        accessed: today,
        reliability: guessReliability(host),
      };
    }
  }
}

/**
 * Adds a citation to sources.yaml for every source the given harvest rules use
 * that isn't there yet. Also adds it to `content.sources`, so a lint right
 * after sees it. With `dry`, only the in-memory copy changes. Returns the ids added.
 */
export function ensureCitations(
  content: ContentBundle,
  harvest: ReadonlyArray<Harvest | HarvestRef>,
  o: { contentDir: string; dry?: boolean; today?: string },
): string[] {
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  const library = content.library ?? {};
  const added: Record<string, Source> = {};
  for (const h of harvest) {
    const spec = resolveHarvest(h, library);
    if (content.sources[spec.source] || added[spec.source]) continue;
    const own = 'use' in h && h.use ? library[h.use]?.citation : undefined;
    const citation: Source | null = own ? { ...own, accessed: today } : synthesizeCitation(spec, today);
    if (citation) added[spec.source] = citation;
  }
  const ids = Object.keys(added);
  if (!ids.length) return [];
  Object.assign(content.sources, added);
  if (!o.dry) {
    const file = join(o.contentDir, 'sources.yaml');
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    appendFileSync(file, `${existing && !existing.endsWith('\n') ? '\n' : ''}\n# Added automatically on ${today} from the harvest rule. Check the title and reliability.\n${stringify(added, { lineWidth: 0 })}`);
  }
  return ids;
}
