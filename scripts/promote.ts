/**
 * Ideas → playable prompts. A prompt idea lives in content/ideas/ (outside the
 * game and the lint), so a half-written one can never break the build. This
 * fills it from its sources and moves it into content/prompts/ only if it
 * passes every content rule.
 *
 *   npm run content:promote -- LIFE-0101 OUT-0140    some ideas
 *   npm run content:promote -- --all                 every idea
 *   options: --dry (check only, move nothing)  --offline (cache only)
 */
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT_DIR } from './_shared';
import { populatePrompt } from './harvest/build';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const ideasDir = join(CONTENT_DIR, 'ideas');
const promptsDir = join(CONTENT_DIR, 'prompts');
mkdirSync(ideasDir, { recursive: true });
const all = readdirSync(ideasDir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
const wanted = flag('all') ? all : args.filter((a) => /^[A-Z]+-\d{4}$/.test(a));
if (!wanted.length) {
  console.error('Usage: npm run content:promote -- <IDEA-ID ...> | --all [--dry] [--offline]');
  process.exit(1);
}

const ready: string[] = [];
const waiting: string[] = [];
for (const id of wanted) {
  const file = join(ideasDir, `${id}.yaml`);
  if (!existsSync(file)) {
    waiting.push(`${id}: no such idea (content/ideas/${id}.yaml)`);
    continue;
  }
  if (existsSync(join(promptsDir, `${id}.yaml`))) {
    waiting.push(`${id}: content/prompts/${id}.yaml already exists; rename the idea`);
    continue;
  }
  const r = await populatePrompt(file, {
    contentDir: CONTENT_DIR,
    cacheDir: join(CONTENT_DIR, 'harvest-cache'),
    offline: flag('offline'),
    dry: flag('dry'),
    fetchImpl: fetch,
    dictPath: '/usr/share/hunspell/en_US.dic',
  });
  const failed = r.sources.filter((s) => !s.ok).map((s) => s.source);
  if (r.citationsAdded.length) console.log(`${id}: ${flag('dry') ? 'would add' : 'added'} ${r.citationsAdded.length} citation${r.citationsAdded.length === 1 ? '' : 's'} to sources.yaml: ${r.citationsAdded.join(', ')}`);
  const sources = r.sources.map((s) => (s.ok ? `${s.source} ${s.names}` : `${s.source} FAILED`)).join(', ');
  if (r.errors.length === 0) {
    if (!flag('dry')) renameSync(file, join(promptsDir, `${id}.yaml`));
    ready.push(`${id}: ${r.curated + r.harvested} answers, Lone Pine ${r.lonePine}${r.review.length ? `, ${r.review.length} for review` : ''}  [${sources}]`);
  } else {
    waiting.push(`${id}: ${r.curated + r.harvested} answers; needs ${r.errors.map((e) => e.split(':')[0]).join(', ')}${failed.length ? `; failed sources: ${failed.join(', ')}` : ''}  [${sources}]`);
  }
}

console.log(`\n${flag('dry') ? 'Ready to promote' : 'Promoted to content/prompts/'} (${ready.length}):`);
ready.forEach((l) => console.log(`  ${l}`));
console.log(`\nStill ideas (${waiting.length}):`);
waiting.forEach((l) => console.log(`  ${l}`));
if (ready.length && !flag('dry')) console.log('\nNext: npm run content:lint. Promoted prompts are drafts; play-test them before scheduling.');
