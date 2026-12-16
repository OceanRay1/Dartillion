/**
 * Accuracy check against your own lists. Put the answers you expect for a
 * prompt in tests/golden/<ID>.txt, one per line ("#" starts a comment), then:
 *
 *   npm run content:golden -- LIFE-0013            # live sources
 *   npm run content:golden -- LIFE-0013 --offline  # cache only
 *   npm run content:golden -- --all --offline      # every prompt with a golden file
 *
 * Reports how many of your expected answers were accepted (recall), how many
 * accepted answers are not on your list (to review, not proof of a leak), and
 * the expected answers that were missed.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeKey } from '../src/answers/normalize';
import { CONTENT_DIR } from './_shared';
import { populatePrompt } from './harvest/build';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const goldenDir = join(process.cwd(), 'tests', 'golden');
const ids = args.includes('--all')
  ? readdirSync(goldenDir).filter((f) => f.endsWith('.txt')).map((f) => f.replace(/\.txt$/, ''))
  : args.filter((a) => /^[A-Z]+-\d{4}$/.test(a));
if (!ids.length) {
  console.error('Usage: npm run content:golden -- <ID ...> | --all  [--offline]');
  process.exit(1);
}

const key = (s: string) => normalizeKey(s);
let totalExpected = 0;
let totalFound = 0;
for (const id of ids) {
  const golden = join(goldenDir, `${id}.txt`);
  if (!existsSync(golden)) {
    console.log(`${id}: no tests/golden/${id}.txt`);
    continue;
  }
  const expected = readFileSync(golden, 'utf8').split('\n').map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);
  const file = ['prompts', 'ideas'].map((d) => join(CONTENT_DIR, d, `${id}.yaml`)).find((f) => existsSync(f));
  if (!file) {
    console.log(`${id}: no prompt or idea file`);
    continue;
  }
  const r = await populatePrompt(file, {
    contentDir: CONTENT_DIR,
    cacheDir: join(CONTENT_DIR, 'harvest-cache'),
    offline,
    dry: true,
    fetchImpl: fetch,
    dictPath: '/usr/share/hunspell/en_US.dic',
  });
  const accepted = new Map(r.accepted.map((a) => [key(a), a]));
  const found = expected.filter((e) => accepted.has(key(e)));
  const missed = expected.filter((e) => !accepted.has(key(e)));
  const expectedKeys = new Set(expected.map(key));
  const extra = r.accepted.filter((a) => !expectedKeys.has(key(a)));
  totalExpected += expected.length;
  totalFound += found.length;
  const pct = expected.length ? Math.round((100 * found.length) / expected.length) : 0;
  console.log(`\n${id}: found ${found.length}/${expected.length} expected (${pct}%), ${extra.length} accepted but not on your list (of ${r.accepted.length})`);
  if (missed.length) console.log(`  missed: ${missed.join(' | ')}`);
  if (extra.length) console.log(`  not on your list: ${extra.slice(0, 60).join(' | ')}${extra.length > 60 ? ' …' : ''}`);
}
if (totalExpected) console.log(`\nAll checked prompts: ${totalFound}/${totalExpected} expected answers accepted (${Math.round((100 * totalFound) / totalExpected)}% recall).`);
