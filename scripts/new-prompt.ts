/**
 * Scaffold a new prompt:
 *   npm run content:new -- --family place --text "Name a residence hall at Dartmouth" [--slots 2,3] [--scope "..."]
 *                          [--use cat-acappella,page-student-orgs] [--no-discover] [--offline]
 * Sources are found automatically from the prompt text (shared library, then a
 * Wikipedia search for matching categories; see scripts/harvest/discover.ts).
 * --use adds library sources by id first; --no-discover writes only those.
 * Missing citations are copied into sources.yaml. Then: npm run content:populate -- <ID>.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadContent } from '../src/content/load';
import { FAMILIES, type Family } from '../src/schedule/select';
import { CONTENT_DIR } from './_shared';
import { ensureCitations } from './harvest/citations';
import { discoverSources, writeHarvest } from './harvest/discover';
import { nextPromptId, promptYaml } from './harvest/prompt-file';

const value = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const family = value('family') as Family | undefined;
const text = value('text');
if (!family || !FAMILIES.includes(family) || !text) {
  console.error(`Usage: npm run content:new -- --family <${FAMILIES.join('|')}> --text "Name a ..." [--slots 1,2] [--scope "..."]`);
  process.exit(1);
}
const uses = (value('use') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const { content } = loadContent(CONTENT_DIR);
const unknown = uses.filter((u) => !content.library?.[u]);
if (unknown.length) {
  console.error(`Not in content/harvest-library.yaml: ${unknown.join(', ')}. Find one with: npm run content:library -- --search <word>`);
  process.exit(1);
}
const id = nextPromptId(CONTENT_DIR, family);
const file = join(CONTENT_DIR, 'prompts', `${id}.yaml`);
if (existsSync(file)) throw new Error(`${file} exists`);
writeFileSync(file, promptYaml({ id, text, family, ...(value('scope') ? { scope: value('scope')! } : {}), ...(value('slots') ? { slots: value('slots')! } : {}) }));
const discover = !process.argv.includes('--no-discover');
const found = discover
  ? await discoverSources(text, value('scope') ?? '', content.library ?? {}, { cacheDir: join(CONTENT_DIR, 'harvest-cache'), offline: process.argv.includes('--offline'), fetchImpl: fetch }, uses)
  : { rules: uses.map((use) => ({ use })), lines: uses.map((u) => `  - { use: ${u} }`), notes: [] };
writeHarvest(file, found.lines);
const cited = ensureCitations(content, found.rules, { contentDir: CONTENT_DIR });
console.log(`Created ${file}`);
console.log(found.rules.length ? `Sources (${found.rules.length}):\n${found.lines.join('\n')}` : 'No sources found.');
for (const n of found.notes) console.log(`  note: ${n}`);
if (cited.length) console.log(`Added ${cited.length} citation${cited.length === 1 ? '' : 's'} to sources.yaml (check them): ${cited.join(', ')}`);
console.log(`Next: npm run content:populate -- ${id}`);
