/**
 * A valid answer someone typed that the game rejected:
 *   npm run content:add -- LIFE-0001 "woccom" ["another"]
 * Appends it to the prompt's seed list and repopulates that prompt.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONTENT_DIR } from './_shared';

const [id, ...answers] = process.argv.slice(2);
if (!id || !answers.length) {
  console.error('Usage: npm run content:add -- <PROMPT-ID> "answer" ["answer" ...]');
  process.exit(1);
}
const file = join(CONTENT_DIR, 'prompts', `${id}.yaml`);
let text = readFileSync(file, 'utf8');
const add = answers.map((a) => JSON.stringify(a.trim())).join(', ');
if (/^seed:\s*\[\s*\]\s*$/m.test(text)) text = text.replace(/^seed:\s*\[\s*\]\s*$/m, `seed: [${add}]`);
else if (/^seed:\s*\[/m.test(text)) text = text.replace(/^seed:\s*\[(.*)\]\s*$/m, (_, inner: string) => `seed: [${inner.trim() ? `${inner.trim()}, ` : ''}${add}]`);
else if (/^seed:\s*$/m.test(text)) text = text.replace(/^seed:\s*$/m, `seed:\n${answers.map((a) => `  - ${JSON.stringify(a.trim())}`).join('\n')}`);
else text = text.replace(/^answers:/m, `seed: [${add}]\nanswers:`);
writeFileSync(file, text);
console.log(`Added ${answers.join(', ')} to ${id}'s seed list.`);
execFileSync('npx', ['tsx', join(import.meta.dirname, 'populate.ts'), id, '--offline'], { stdio: 'inherit' });
