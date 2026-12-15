/**
 * Scaffold a new prompt:
 *   npm run content:new -- --family place --text "Name a residence hall at Dartmouth" [--slots 2,3] [--scope "..."]
 * Then fill in `seed` and `harvest` and run npm run content:populate -- <ID>.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAMILIES, FAMILY_PREFIX, type Family } from '../src/schedule/select';
import { CONTENT_DIR } from './_shared';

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
const prefix = FAMILY_PREFIX[family];
const dir = join(CONTENT_DIR, 'prompts');
const nums = readdirSync(dir).map((f) => new RegExp(`^${prefix}-(\\d{4})\\.yaml$`).exec(f)?.[1]).filter(Boolean).map(Number);
const id = `${prefix}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0')}`;
const file = join(dir, `${id}.yaml`);
if (existsSync(file)) throw new Error(`${file} exists`);
writeFileSync(file, `id: ${id}
text: ${JSON.stringify(text)}
scope: ${JSON.stringify(value('scope') ?? 'Past or present both count.')}
family: ${family}
shape: ${family === 'word' ? 'wordplay' : 'recall'}
slots: [${value('slots') ?? '2, 3'}]
status: draft
lonePine: auto
notAnswers: []
# Spellings to accept automatically (see docs/CONTENT_GUIDE.md).
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
# Starter answers, most common first. Their order sets their rarity.
seed: []
# Where to look. Kinds: wikipedia (page + sections), category, sparql, page (url), dictionary.
# Every source needs an entry in sources.yaml for its citation.
harvest: []
#  - { source: wiki-example, kind: wikipedia, page: "Dartmouth College", sections: [Campus], pick: links }
#  - { source: dartmouth-example, kind: page, url: "https://home.dartmouth.edu/...", pick: bullets }
answers:
`);
console.log(`Created ${file}. Add seed and harvest, then: npm run content:populate -- ${id}`);
