/** Interface copy in one place, so the voice stays consistent. */
import type { Feedback } from './climb';

export const FEEDBACK: Record<Exclude<Feedback, null>, string> = {
  miss: 'Nope.',
  ambiguous: 'That’s close to more than one answer. Be more specific.',
  invalid: 'Type an answer.',
  too_long: 'Too long.',
  network: 'Connection trouble. Try again.',
  limit: 'Maybe its time to stop guessing. Prompt out of tries.',
};

export const fmtFeet = (ft: number) => `${ft.toLocaleString('en-US')} ft`;

export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
