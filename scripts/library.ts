/**
 * The shared source library (content/harvest-library.yaml).
 *
 *   npm run content:library                      list every source by topic
 *   npm run content:library -- --search alumni   only sources matching a word
 *   npm run content:library -- --markdown        write docs/source-library.md
 *   npm run content:library -- --check [ids…]    fetch live, count names, show samples
 *                                                (add --offline to use the cache only)
 *
 * A new prompt uses a source with  harvest: [{ use: <id> }].
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadContent } from '../src/content/load';
import { resolveHarvest, type LibraryEntry } from '../src/content/schema';
import { CONTENT_DIR } from './_shared';
import { isTrusted, namesFrom } from './harvest/build';
import { fetchSource } from './harvest/fetch';
import { cleanName } from './harvest/names';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const value = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const { content } = loadContent(CONTENT_DIR);
const library = content.library ?? {};

/** Which prompts and ideas use each source. */
function usage(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  for (const dir of ['prompts', 'ideas']) {
    const d = join(CONTENT_DIR, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((x) => x.endsWith('.yaml'))) {
      const raw = parse(readFileSync(join(d, f), 'utf8')) as { id?: string; harvest?: Array<{ use?: string }> } | null;
      for (const h of raw?.harvest ?? []) if (h.use) used.set(h.use, [...(used.get(h.use) ?? []), raw?.id ?? f]);
    }
  }
  return used;
}

const trusted = (id: string, _e: LibraryEntry) => isTrusted(resolveHarvest({ use: id }, library));
const search = value('search')?.toLowerCase();
const entries = Object.entries(library).filter(([id, e]) => !search || `${id} ${e.about} ${e.topics.join(' ')}`.toLowerCase().includes(search));

if (flag('check')) {
  const wanted = args.filter((a) => library[a]);
  const ids = wanted.length ? wanted : entries.map(([id]) => id);
  const rows: string[] = [];
  let bad = 0;
  for (const id of ids) {
    const spec = resolveHarvest({ use: id }, library);
    try {
      const got = await fetchSource(spec, { cacheDir: join(CONTENT_DIR, 'harvest-cache'), offline: flag('offline'), fetchImpl: fetch, dictPath: '/usr/share/hunspell/en_US.dic' });
      const names = namesFrom(spec, got.text).map((l) => cleanName(l.split('\t')[0] ?? '', spec)?.name).filter((n): n is string => !!n);
      const unique = [...new Set(names)];
      if (!unique.length) bad += 1;
      const line = `${unique.length ? 'ok  ' : 'EMPTY'} ${id.padEnd(30)} ${String(unique.length).padStart(5)} names${got.from === 'cache' ? ' (cache)' : ''}${got.warning ? ` WARNING ${got.warning}` : ''}  e.g. ${unique.slice(0, 6).join(' | ')}`;
      console.log(line);
      rows.push(`| ${unique.length ? 'ok' : '**empty**'} | ${id} | ${unique.length} | ${unique.slice(0, 8).join(', ').replace(/\|/g, '/')} |`);
    } catch (e) {
      bad += 1;
      const msg = (e as Error).message.slice(0, 140);
      console.log(`FAIL  ${id.padEnd(30)} ${msg}`);
      rows.push(`| **failed** | ${id} | 0 | ${msg.replace(/\|/g, '/')} |`);
    }
    if (!flag('offline')) await new Promise((r) => setTimeout(r, 400)); // be polite to Wikipedia and Wikidata
  }
  mkdirSync(join(CONTENT_DIR, '..', 'reports'), { recursive: true });
  writeFileSync(join(CONTENT_DIR, '..', 'reports', 'library-check.md'),
    `# Source library check\n\n${ids.length - bad} of ${ids.length} sources returned names.\nFix or remove the failed and empty ones in content/harvest-library.yaml.\n\n| Status | Source | Names | Sample |\n|---|---|---|---|\n${rows.join('\n')}\n`);
  console.log(`\n${ids.length - bad} of ${ids.length} returned names. Report: reports/library-check.md`);
  process.exit(0);
}

const used = usage();
const byTopic = new Map<string, Array<[string, LibraryEntry]>>();
for (const [id, e] of entries) byTopic.set(e.topics[0]!, [...(byTopic.get(e.topics[0]!) ?? []), [id, e]]);
const topics = [...byTopic.keys()].sort();

if (flag('markdown')) {
  const out = ['# Source library', '', `${entries.length} shared sources. Use one in a prompt with \`harvest: [{ use: <id> }]\`.`,
    '**Trusted** sources add answers on their own; the others only confirm seed answers or a second website.', ''];
  for (const t of topics) {
    out.push(`## ${t}`, '', '| Source | Trusted | What it yields | Used by |', '|---|---|---|---|');
    for (const [id, e] of byTopic.get(t)!) out.push(`| \`${id}\` | ${trusted(id, e) ? 'yes' : ''} | ${e.about} | ${(used.get(id) ?? []).length} |`);
    out.push('');
  }
  mkdirSync(join(CONTENT_DIR, '..', 'docs'), { recursive: true });
  writeFileSync(join(CONTENT_DIR, '..', 'docs', 'source-library.md'), out.join('\n'));
  console.log(`Wrote docs/source-library.md (${entries.length} sources).`);
  process.exit(0);
}

for (const t of topics) {
  console.log(`\n${t}`);
  for (const [id, e] of byTopic.get(t)!) console.log(`  ${id.padEnd(30)} ${trusted(id, e) ? 'trusted' : '       '}  used ×${String((used.get(id) ?? []).length).padEnd(3)} ${e.about}`);
}
console.log(`\n${entries.length} sources. Use one with  harvest: [{ use: <id> }]`);
