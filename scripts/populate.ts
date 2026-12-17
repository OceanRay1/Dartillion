/**
 * Fill prompts' answer banks from their `seed` and `harvest` sources. No AI, no keys.
 *
 *   npm run content:populate -- LIFE-0001 UV-0001   some prompts
 *   npm run content:populate -- --all               every prompt with a harvest or seed
 *   options: --offline (cache only)  --dry (report, don't write)  --dict <hunspell .dic>
 *            --aliases (also collect Wikipedia redirects and Wikidata alternative labels
 *            for rules that don't say; library sources already do)
 *            --discover (find sources for a prompt whose harvest is empty; a fresh prompt
 *            with no harvest, seed or answers does this on its own)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadContent } from '../src/content/load';
import type { Harvest, HarvestRef } from '../src/content/schema';
import { CONTENT_DIR } from './_shared';
import { MARKER, populatePrompt } from './harvest/build';
import { discoverSources, writeHarvest } from './harvest/discover';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const value = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = join(CONTENT_DIR, 'prompts');
const wanted = flag('all')
  ? readdirSync(dir).filter((f) => f.endsWith('.yaml') && /^(harvest|seed):/m.test(readFileSync(join(dir, f), 'utf8'))).map((f) => f.replace(/\.yaml$/, ''))
  : args.filter((a) => /^[A-Z]+-\d{4}$/.test(a));
if (!wanted.length) {
  console.error('Usage: npm run content:populate -- <PROMPT-ID ...> | --all [--offline] [--dry]');
  process.exit(1);
}
let failed = 0;
for (const id of wanted) {
  const file = join(dir, `${id}.yaml`);
  if (!existsSync(file)) {
    console.error(`${id}: no such prompt file`);
    failed += 1;
    continue;
  }
  // A fresh prompt with no sources (or any prompt with an empty harvest, with --discover)
  // gets sources found from its text before populating.
  const draftText = readFileSync(file, 'utf8');
  const raw = parse(draftText.split(MARKER)[0] ?? draftText) as { text?: string; scope?: string; harvest?: unknown[]; seed?: unknown[]; answers?: unknown[] } | null;
  let discovered: Array<Harvest | HarvestRef> = [];
  const fresh = !raw?.harvest?.length && !raw?.seed?.length && !raw?.answers?.length;
  if (raw && !raw.harvest?.length && (fresh || flag('discover'))) {
    const { content } = loadContent(CONTENT_DIR);
    const found = await discoverSources(raw.text ?? '', raw.scope ?? '', content.library ?? {}, { cacheDir: join(CONTENT_DIR, 'harvest-cache'), offline: flag('offline'), fetchImpl: fetch });
    console.log(`${id}: no sources yet; found ${found.rules.length}:\n${found.lines.join('\n')}${found.notes.map((n) => `\n    note: ${n}`).join('')}`);
    discovered = found.rules;
    if (!flag('dry') && found.lines.length) writeHarvest(file, found.lines);
    else if (flag('dry') && found.lines.length) console.log(`    (dry run: not written; run without --dry to keep them)`);
  }
  const r = await populatePrompt(file, {
    contentDir: CONTENT_DIR,
    cacheDir: join(CONTENT_DIR, 'harvest-cache'),
    offline: flag('offline'),
    dry: flag('dry'),
    aliases: flag('aliases'),
    ...(flag('dry') && discovered.length ? { harvest: discovered } : {}),
    fetchImpl: fetch,
    dictPath: value('dict') ?? '/usr/share/hunspell/en_US.dic',
  });
  const srcs = r.sources.map((s) => (s.ok ? `${s.source} ${s.names}${s.from === 'cache' ? ' (cached)' : ''}${s.aliases ? ` +${s.aliases} aliases` : ''}${s.warning ? ` WARNING: ${s.warning}` : ''}` : `${s.source} FAILED: ${s.error}`)).join('; ');
  const cited = r.citationsAdded.length ? `\n    added ${r.citationsAdded.length} citation${r.citationsAdded.length === 1 ? '' : 's'} to sources.yaml (check them): ${r.citationsAdded.join(', ')}` : '';
  const factNote = r.lonePineFact === 'summary' ? ' (fact from its Wikipedia article)' : r.lonePineFact === 'listed' ? ' (placeholder fact; write lonePineFact for a real one)' : '';
  const empty = r.curated + r.harvested === 0
    ? `\n    NO ANSWERS: every prompt needs at least one, so this file fails lint until it has some. Add a seed list, check the sources (npm run content:library -- --check <id>), or move it to content/ideas/.`
    : '';
  const left = r.review.length ? `\n    ${r.review.length} left out for review (reports/review/${id}.md)` : '';
  console.log(`${id}: ${r.curated} hand-written + ${r.harvested} harvested → ${r.status}, Lone Pine ${r.lonePine}${factNote}${srcs ? `\n    ${srcs}` : ''}${cited}${empty}${left}${r.blockers.length ? `\n    draft because: ${[...new Set(r.blockers.map((b) => b.split(':')[0]))].map((c) => `${c} ×${r.blockers.filter((b) => b.startsWith(c + ':')).length}`).join(', ')}` : ''}${r.errors.length ? `\n    still needs: ${r.errors.join(' | ')}` : ''}`);
}
console.log('\nNext: npm run content:lint, then play it with npm run dev.');
process.exit(failed ? 1 : 0);
