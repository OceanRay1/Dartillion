/**
 * Daily boundaries in Hanover time. Date keys are "YYYY-MM-DD" strings in the
 * game's time zone, computed with Intl so daylight saving is handled by the
 * platform rather than by hand.
 */
import { GAME_CONFIG } from '../engine/config';

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface WallTime { year: number; month: number; day: number; hour: number; minute: number; second: number }

function wallTime(instant: number, timeZone: string): WallTime {
  const out: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return {
    year: out.year!, month: out.month!, day: out.day!,
    hour: out.hour! % 24, minute: out.minute!, second: out.second!,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function isDateKey(value: string): boolean {
  const m = DATE_KEY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

function parse(key: string): [number, number, number] {
  if (!isDateKey(key)) throw new Error(`Not a date key: ${key}`);
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

export function dateKeyFor(instant: Date | number, timeZone = GAME_CONFIG.timeZone): string {
  const t = wallTime(typeof instant === 'number' ? instant : instant.getTime(), timeZone);
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

export function addDays(key: string, days: number): string {
  const [y, m, d] = parse(key);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

export function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = parse(from);
  const [y2, m2, d2] = parse(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** The instant a local calendar day begins. */
export function startOfDay(key: string, timeZone = GAME_CONFIG.timeZone): Date {
  const [y, m, d] = parse(key);
  const utcMidnight = Date.UTC(y, m - 1, d);
  // First guess: shift UTC midnight by the zone's offset at that moment.
  let guess = utcMidnight;
  for (let i = 0; i < 4; i++) {
    const w = wallTime(guess, timeZone);
    const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
    const delta = wallAsUtc - utcMidnight;
    if (delta === 0) return new Date(guess);
    guess -= delta;
  }
  // Midnight doesn't exist that day (not the case for America/New_York):
  // fall back to the first instant whose date key matches.
  while (dateKeyFor(guess, timeZone) !== key) guess += 60_000;
  return new Date(guess);
}

export function nextResetAt(now: Date | number, timeZone = GAME_CONFIG.timeZone): Date {
  return startOfDay(addDays(dateKeyFor(now, timeZone), 1), timeZone);
}

/** Climb #1 is the launch day. */
export function climbNumber(key: string, launchKey: string): number {
  return daysBetween(launchKey, key) + 1;
}
