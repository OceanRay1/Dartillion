/**
 * Which five prompts a date gets. Deterministic for a date and content
 * version, so every server instance agrees without shared state.
 */
import { climbNumber, daysBetween } from '../src/schedule/dateKey';
import { selectChallenge, type PromptMeta, type PromptStatus } from '../src/schedule/select';
import type { ServerBank } from '../src/validate/bank';

export interface ChallengeOptions {
  allowUnverified: boolean;
  /** Lowest status served. Overrides allowUnverified when set. */
  minStatus?: PromptStatus;
}

const ORDER: PromptStatus[] = ['verified', 'sourced', 'draft'];

export interface Challenge {
  dateKey: string;
  climbNumber: number;
  promptIds: string[];
  source: 'schedule' | 'fallback' | 'fallback-recycled';
}

const cache = new Map<string, Challenge>();

export function challengeFor(bank: ServerBank, dateKey: string, options: ChallengeOptions): Challenge {
  const key = `${bank.contentHash}:${dateKey}:${options.allowUnverified}:${options.minStatus ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const min = options.minStatus ?? (options.allowUnverified ? 'draft' : 'verified');
  const allowed: PromptStatus[] = ORDER.slice(0, ORDER.indexOf(min) + 1);
  const prompts: PromptMeta[] = Object.entries(bank.meta)
    .filter(([, m]) => allowed.includes(m.status as PromptStatus))
    .map(([id, m]) => ({ id, family: m.family as PromptMeta['family'], shape: m.shape as PromptMeta['shape'], slots: m.slots, status: m.status as PromptStatus }));

  // Scheduled days must only use prompts this server is allowed to serve.
  const schedule = bank.schedule.filter((d) => d.prompts.every((id) => prompts.some((p) => p.id === id)));
  const lastRun: Record<string, string> = {};
  for (const day of schedule) {
    if (daysBetween(day.date, dateKey) <= 0) continue;
    for (const id of day.prompts) if (!lastRun[id] || lastRun[id]! < day.date) lastRun[id] = day.date;
  }

  let selection;
  let source: Challenge['source'];
  try {
    selection = selectChallenge({ dateKey, schedule, prompts, lastRun, allowedStatuses: allowed });
    source = selection.source;
  } catch {
    // The bank is too small to honor the rerun cooldown: recycle the least
    // recently used prompts rather than leave the day blank.
    selection = selectChallenge({ dateKey, schedule, prompts, lastRun, allowedStatuses: allowed, cooldownDays: 0 });
    source = 'fallback-recycled';
  }

  const challenge: Challenge = {
    dateKey,
    climbNumber: climbNumber(dateKey, bank.launch),
    promptIds: selection.promptIds,
    source,
  };
  if (cache.size > 64) cache.clear();
  cache.set(key, challenge);
  return challenge;
}
