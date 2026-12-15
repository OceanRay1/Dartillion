/**
 * For a wordplay prompt with `letters:`, append every dictionary word that
 * fits and isn't already an answer or alias. New words get the `dictionary`
 * signal (held at Trippee) and need_check until a human reviews them.
 *
 *   npm run content:letters -- WORD-0001 [--dict /usr/share/hunspell/en_US.dic] [--dry]
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalizeKey } from '../src/answers/normalize';
import { fitsLetters } from '../src/content/letters';
import { PromptSchema } from '../src/content/schema';
import { CONTENT_DIR } from './_shared';

const id = process.argv[2];
const dictArg = process.argv.indexOf('--dict');
const dictPath = dictArg > 0 ? process.argv[dictArg + 1]! : '/usr/share/hunspell/en_US.dic';
const dry = process.argv.includes('--dry');
if (!id) {
  console.error('Usage: npm run content:letters -- <PROMPT-ID> [--dict path] [--dry]');
  process.exit(1);
}
const file = join(CONTENT_DIR, 'prompts', `${id}.yaml`);
const prompt = PromptSchema.parse(parse(readFileSync(file, 'utf8')));
if (!prompt.letters) throw new Error(`${id} has no letters: field.`);
if (!existsSync(dictPath)) throw new Error(`No dictionary at ${dictPath}.`);

const min = prompt.minLength ?? 1;
const taken = new Set(prompt.answers.flatMap((a) => [a.canonical, ...a.aliases].map((n) => normalizeKey(n).replace(/ /g, ''))));
for (const n of prompt.notAnswers) taken.add(normalizeKey(n).replace(/ /g, ''));

const found = new Set<string>();
const lines = readFileSync(dictPath, 'utf8').split('\n').slice(1);
for (const line of lines) {
  const [base = '', flags = ''] = line.trim().split('/');
  // Lowercase only: capitalized entries are names, which the scope excludes.
  if (!/^[a-z]+$/.test(base)) continue;
  for (const w of flags.includes('S') ? [base, `${base}s`] : [base]) {
    if (w.length >= min && fitsLetters(w, prompt.letters) && !taken.has(w)) found.add(w);
  }
}

const words = [...found].sort();
const yaml = words
  .map((w) => `  - { id: ${w}, canonical: ${w}, sources: [letters-check, hunspell-en-us], verification: needs_check, signals: [dictionary] }`)
  .join('\n');
if (dry) {
  console.log(yaml);
} else if (words.length) {
  appendFileSync(file, `\n  # Added by scripts/letters-from-dictionary.ts from ${dictPath}.\n${yaml}\n`);
}
console.log(`${words.length} new word(s) for ${id}${dry ? ' (dry run)' : ''}.`);
