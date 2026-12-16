/**
 * A text list of every prompt, grouped by category, written to
 * content/prompts-list.txt. Rebuilt from the files on disk each time, so new
 * prompts appear automatically. Shows counts, not answer names.
 *
 *   npm run content:list
 *   npm run content:list -- --ideas    also include content/ideas (not yet in the game)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadContent } from '../src/content/load';
import { FAMILIES } from '../src/schedule/select';
import { CONTENT_DIR } from './_shared';

const withIdeas = process.argv.includes('--ideas');
const { content } = loadContent(CONTENT_DIR);

type Entry = { id: string; family: string; text: string; status: string; lonePine: string; count: number };
const entries: Entry[] = content.prompts.map(({ prompt }) => ({
  id: prompt.id,
  family: prompt.family,
  text: prompt.text,
  status: prompt.status,
  lonePine: prompt.answers.find((a) => a.id === prompt.lonePine)?.canonical ?? '(none)',
  count: prompt.answers.length,
}));

if (withIdeas) {
  const dir = join(CONTENT_DIR, 'ideas');
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.yaml')) : []) {
    const raw = parse(readFileSync(join(dir, f), 'utf8')) as { id: string; family: string; text: string };
    entries.push({ id: raw.id, family: raw.family, text: raw.text, status: 'idea', lonePine: '-', count: 0 });
  }
}

const out: string[] = [];
out.push('Dartillion prompts, by category');
out.push(`Generated ${new Date().toISOString().slice(0, 10)}. ${content.prompts.length} prompts${withIdeas ? `, ${entries.length - content.prompts.length} ideas` : ''}.`);
out.push('');

const familyOrder = [...FAMILIES as readonly string[], ...new Set(entries.map((e) => e.family))];
for (const fam of [...new Set(familyOrder)]) {
  const group = entries.filter((e) => e.family === fam).sort((a, b) => a.id.localeCompare(b.id));
  if (!group.length) continue;
  out.push(`== ${fam.charAt(0).toUpperCase() + fam.slice(1)} (${group.length}) ==`);
  for (const e of group) {
    out.push(`${e.id}  [${e.status}]  ${e.text}`);
    out.push(`    Lone Pine: ${e.lonePine}   Answers: ${e.count}`);
  }
  out.push('');
}

writeFileSync(join(CONTENT_DIR, 'prompts-list.txt'), out.join('\n'));
console.log(`Wrote content/prompts-list.txt (${entries.length} entries)`);
