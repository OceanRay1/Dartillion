/**
 * A text list of prompts, grouped by category, written to
 * content/prompts-list.txt. Rebuilt from the files on disk each time, so new
 * prompts appear automatically. Shows counts, not answer names.
 *
 *   npm run content:list                 prompts that haven't been played yet (played ones are hidden)
 *   npm run content:list -- --all        everything, played prompts included
 *   npm run content:list -- --upcoming   only prompts scheduled for today or later
 *   npm run content:list -- --drafts     only prompts whose status is draft
 *   npm run content:list -- --ideas      also include content/ideas (not yet in the game)
 *   npm run content:list -- --today 2027-01-10   pretend it's that day
 *
 * "Played" comes from content/schedule.yaml: every day a prompt is scheduled is
 * before today. Nothing moves; the files stay where they are.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadContent } from '../src/content/load';
import { FAMILIES } from '../src/schedule/select';
import { CONTENT_DIR } from './_shared';
import { coverage } from './harvest/coverage';
import { filterPrompts, scheduledDates, scheduleNote } from './list-filter';
import { GAME_CONFIG } from '../src/engine/config';
import { climbNumber, dateKeyFor, isDateKey } from '../src/schedule/dateKey';

const withIdeas = process.argv.includes('--ideas');
const flagValue = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const todayArg = flagValue('today');
if (todayArg && !isDateKey(todayArg)) throw new Error(`--today needs a date like 2027-01-10, not "${todayArg}"`);
const today = todayArg ?? dateKeyFor(Date.now(), GAME_CONFIG.timeZone);
const flags = { all: process.argv.includes('--all'), upcoming: process.argv.includes('--upcoming'), drafts: process.argv.includes('--drafts') };
const { content } = loadContent(CONTENT_DIR);

type Entry = { id: string; family: string; text: string; status: string; lonePine: string; count: number; coverage?: string; flags?: string[] };

const entries: Entry[] = content.prompts.map(({ prompt }) => ({
  id: prompt.id,
  family: prompt.family,
  text: prompt.text,
  status: prompt.status,
  lonePine: prompt.answers.find((a) => a.id === prompt.lonePine)?.canonical ?? '(none)',
  count: prompt.answers.length,
  ...(() => { const c = coverage(prompt, content.library ?? {}); return { coverage: c.line, flags: c.flags }; })(),
}));

if (withIdeas) {
  const dir = join(CONTENT_DIR, 'ideas');
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.yaml')) : []) {
    const raw = parse(readFileSync(join(dir, f), 'utf8')) as { id: string; family: string; text: string };
    entries.push({ id: raw.id, family: raw.family, text: raw.text, status: 'idea', lonePine: '-', count: 0 });
  }
}

const dates = scheduledDates(content.schedule);
const { shown, hiddenPlayed } = filterPrompts(entries, content.schedule, today, flags);
const shownNote = [flags.all ? 'everything' : 'not yet played', flags.upcoming ? 'scheduled for today or later' : '', flags.drafts ? 'drafts only' : ''].filter(Boolean).join(', ');

const out: string[] = [];
const climb = climbNumber(today, content.schedule.launch);
const day = climb >= 1 ? `Climb #${climb}` : `before launch (Climb #1 is ${content.schedule.launch})`;
const played = entries.filter((e) => scheduleNote(dates.get(e.id), today)?.startsWith('played')).length;
out.push('Dartillion prompts, by category');
out.push(`Today: ${today} · ${day} · ${played} played, ${entries.length - played} still to come`);
out.push(`Generated ${new Date().toISOString().slice(0, 10)} (today: ${today}). Showing ${shown.length} of ${entries.length}: ${shownNote}.`);
if (hiddenPlayed) out.push(`${hiddenPlayed} played prompt${hiddenPlayed === 1 ? ' is' : 's are'} hidden (scheduled only before ${today}). Add --all to show them.`);
out.push('');

const familyOrder = [...FAMILIES as readonly string[], ...new Set(shown.map((e) => e.family))];
for (const fam of [...new Set(familyOrder)]) {
  const group = shown.filter((e) => e.family === fam).sort((a, b) => a.id.localeCompare(b.id));
  if (!group.length) continue;
  out.push(`== ${fam.charAt(0).toUpperCase() + fam.slice(1)} (${group.length}) ==`);
  for (const e of group) {
    const when = scheduleNote(dates.get(e.id), today);
    out.push(`${when?.startsWith('played') ? 'PLAYED  ' : ''}${e.id}  [${e.status}]  ${e.text}`);
    out.push(`    Lone Pine: ${e.lonePine}   Answers: ${e.count}${e.flags?.length ? `   [${e.flags.join('; ')}]` : ''}${when ? `   (${when})` : ''}`);
    if (e.coverage) out.push(`    ${e.coverage}`);
  }
  out.push('');
}

writeFileSync(join(CONTENT_DIR, 'prompts-list.txt'), out.join('\n'));
console.log(`Wrote content/prompts-list.txt (${shown.length} shown${hiddenPlayed ? `, ${hiddenPlayed} played hidden` : ''})`);
