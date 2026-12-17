/**
 * Which prompts `content:list` shows. Played prompts (every scheduled day is
 * before today) are hidden by default, so old ones don't need moving out of
 * content/prompts/. The schedule decides; no files move.
 */
import type { Schedule } from '../src/content/schema';

export type Played = 'past' | 'upcoming' | 'unscheduled';

export interface ListFlags {
  /** Show everything, played prompts included. */
  all?: boolean;
  /** Only prompts scheduled for today or later. */
  upcoming?: boolean;
  /** Only prompts whose status is draft. */
  drafts?: boolean;
}

/** Prompt id → the dates it is scheduled on, sorted. */
export function scheduledDates(schedule: Schedule): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const day of schedule.days) for (const id of day.prompts) map.set(id, [...(map.get(id) ?? []), day.date]);
  for (const dates of map.values()) dates.sort();
  return map;
}

/** Played = it has been scheduled, and only on days before today. */
export function playedState(dates: readonly string[] | undefined, today: string): Played {
  if (!dates?.length) return 'unscheduled';
  return dates.some((d) => d >= today) ? 'upcoming' : 'past';
}

export function filterPrompts<T extends { id: string; status: string }>(
  entries: readonly T[],
  schedule: Schedule,
  today: string,
  flags: ListFlags = {},
): { shown: T[]; hiddenPlayed: number } {
  const dates = scheduledDates(schedule);
  const state = (e: T) => playedState(dates.get(e.id), today);
  let shown = flags.all ? [...entries] : entries.filter((e) => state(e) !== 'past');
  if (flags.upcoming) shown = shown.filter((e) => state(e) === 'upcoming');
  if (flags.drafts) shown = shown.filter((e) => e.status === 'draft');
  const hiddenPlayed = flags.all ? 0 : entries.filter((e) => state(e) === 'past').length;
  return { shown, hiddenPlayed };
}

/** "next 2027-01-08", "played 2027-01-07", or null when it isn't on the schedule. */
export function scheduleNote(dates: readonly string[] | undefined, today: string): string | null {
  if (!dates?.length) return null;
  const next = dates.find((d) => d >= today);
  return next ? `next ${next}` : `played ${dates[dates.length - 1]}`;
}
