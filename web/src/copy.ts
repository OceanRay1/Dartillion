/** Interface copy in one place, so the voice stays consistent. */
import type { TierId } from '../../src/engine/tiers';
import type { Feedback } from './climb';

export const FEEDBACK: Record<Exclude<Feedback, null>, string> = {
  miss: 'Nope.',
  ambiguous: 'That’s close to more than one answer. Be more specific.',
  invalid: 'Type an answer.',
  too_long: 'Too long.',
  network: 'Connection trouble. Try again.',
  limit: 'Maybe it’s time to stop guessing. Prompt out of tries.',
};

/**
 * Reveal lines by tier, for answers the content has no line for. They roast
 * the player, never an answer's community.
 */
export const TIER_LINES: Record<TierId, readonly string[]> = {
  prospie: ['You definitely own a Patagonia vest.', 'That answer came with a lanyard.', 'Peaked at orientation. Respectfully.'],
  tour_guide: ['Said while walking backwards.', 'Fun fact: everyone knows that fun fact.', 'You’d say this to a prospie’s parents.'],
  trippee: ['Still smells faintly of the Lodj.', 'You’ve done the Salty Dog Rag. Badly.', 'A first-year who just found the second floor of Collis.'],
  uga: ['You actually survived a winter D-Plan.', 'You have a strong opinion about FoCo’s dark side.', 'You know which Novack outlets work.'],
  croo: ['You’ve sung at the Lodj and meant it.', 'This answer has a DOC cabin key.', 'Your boots have seen Moosilauke in March.'],
  lone_pine: ['The Lone Pine. Nobody else is up here.'],
};
export const TIMEOUT_LINES: readonly string[] = ['You froze. Very February of you.', 'The bus to the Lodj left without you.', 'The moose sat down. So did you.'];
export const MISS_LINES: readonly string[] = ['Not even a Hanover rumor.', 'Cornell would’ve taken that.', 'That’s not on any map of Hanover.', 'The moose winced.', 'Back to the Lodj with that one.', 'Bold guess. Wrong mountain.'];
/** A wrong answer that names a rival school gets its own line. Only misses ever reach this. */
export const RIVAL_LINES: ReadonlyArray<[string, string]> = [
  ['harvard', 'Wrong school, wrong state, wrong vibe.'],
  ['yale', 'Yale? On this mountain? Bold.'],
  ['princeton', 'Princeton doesn’t have a Lodj.'],
  ['cornell', 'Even Cornell said no to that one.'],
  ['brown', 'Brown says there are no wrong answers. We do.'],
  ['columbia', 'Columbia is a subway stop, not an answer.'],
  ['penn', 'Penn would’ve given partial credit. We won’t.'],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The same answer to the same prompt always gets the same line, so screenshots match. */
export function tierLine(tier: TierId, seed: string): string {
  const lines = TIER_LINES[tier];
  return lines[hash(seed) % lines.length]!;
}

export function timeoutLine(seed: string): string {
  return TIMEOUT_LINES[hash(seed) % TIMEOUT_LINES.length]!;
}

let lastMiss = -1;
/** A rival school's line if the guess names one, otherwise a different line from last time. */
export function missLine(input: string): string {
  const words = input.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, ' ').split(/\s+/);
  const rival = RIVAL_LINES.find(([name]) => words.includes(name));
  if (rival) return rival[1];
  let i = Math.floor(Math.random() * MISS_LINES.length);
  if (i === lastMiss) i = (i + 1) % MISS_LINES.length;
  lastMiss = i;
  return MISS_LINES[i]!;
}

export const fmtFeet = (ft: number) => `${ft.toLocaleString('en-US')} ft`;

export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
