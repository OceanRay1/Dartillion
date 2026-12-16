/**
 * Fill prompts' answer banks from their `seed` and `harvest` sources. No AI, no keys.
 *
 *   npm run content:populate -- LIFE-0001 UV-0001   some prompts
 *   npm run content:populate -- --all               every prompt with a harvest or seed
 *   options: --offline (cache only)  --dry (report, don't write)  --dict <hunspell .dic>
 *            --aliases (also collect Wikipedia redirects and Wikidata alternative labels
 *            for rules that don't say; library sources already do)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT_DIR } from './_shared';
import { populatePrompt } from './harvest/build';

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
  const r = await populatePrompt(file, {
    contentDir: CONTENT_DIR,
    cacheDir: join(CONTENT_DIR, 'harvest-cache'),
    offline: flag('offline'),
    dry: flag('dry'),
    aliases: flag('aliases'),
    fetchImpl: fetch,
    dictPath: value('dict') ?? '/usr/share/hunspell/en_US.dic',
  });
  const srcs = r.sources.map((s) => (s.ok ? `${s.source} ${s.names}${s.from === 'cache' ? ' (cached)' : ''}${s.aliases ? ` +${s.aliases} aliases` : ''}${s.warning ? ` WARNING: ${s.warning}` : ''}` : `${s.source} FAILED: ${s.error}`)).join('; ');
  const cited = r.citationsAdded.length ? `\n    added ${r.citationsAdded.length} citation${r.citationsAdded.length === 1 ? '' : 's'} to sources.yaml (check them): ${r.citationsAdded.join(', ')}` : '';
  const left = r.review.length ? `\n    ${r.review.length} left out for review (reports/review/${id}.md)` : '';
  console.log(`${id}: ${r.curated} hand-written + ${r.harvested} harvested → ${r.status}, Lone Pine ${r.lonePine}${srcs ? `\n    ${srcs}` : ''}${cited}${left}${r.blockers.length ? `\n    draft because: ${[...new Set(r.blockers.map((b) => b.split(':')[0]))].map((c) => `${c} ×${r.blockers.filter((b) => b.startsWith(c + ':')).length}`).join(', ')}` : ''}${r.errors.length ? `\n    still needs: ${r.errors.join(' | ')}` : ''}`);
}
console.log('\nNext: npm run content:lint, then play it with npm run dev.');
process.exit(failed ? 1 : 0);
