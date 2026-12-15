import { TIER_IDS, type TierId } from '../../src/engine/tiers';
import { addDays, daysBetween } from '../../src/schedule/dateKey';
import type { ClimbRecord } from './storage';

export interface PlayerStats {
  played: number;
  currentStreak: number;
  bestStreak: number;
  summits: number;
  lonePines: number;
  bestElevation: number;
  averageElevation: number;
  tiers: Record<TierId | 'timeout', number>;
  playedToday: boolean;
}

/** Trail days: consecutive days climbed. A streak survives until a day is missed. */
export function computeStats(records: Readonly<Record<string, ClimbRecord>>, todayKey: string): PlayerStats {
  const keys = Object.keys(records).filter((k) => daysBetween(k, todayKey) >= 0).sort();
  const tiers = Object.fromEntries([...TIER_IDS, 'timeout'].map((t) => [t, 0])) as PlayerStats['tiers'];
  let bestStreak = 0;
  let run = 0;
  let prev: string | null = null;
  let elevationSum = 0;
  let bestElevation = 0;
  let summits = 0;
  let lonePines = 0;

  for (const key of keys) {
    const r = records[key]!;
    run = prev !== null && daysBetween(prev, key) === 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    prev = key;
    elevationSum += r.elevationFt;
    bestElevation = Math.max(bestElevation, r.elevationFt);
    if (r.total >= r.maxPoints && r.maxPoints > 0) summits += 1;
    for (const res of r.results) {
      if (res.outcome.kind === 'timeout') tiers.timeout += 1;
      else {
        tiers[res.outcome.tier] += 1;
        if (res.outcome.tier === 'lone_pine') lonePines += 1;
      }
    }
  }

  const playedToday = Boolean(records[todayKey]);
  let currentStreak = 0;
  let cursor = playedToday ? todayKey : addDays(todayKey, -1);
  while (records[cursor]) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  return {
    played: keys.length,
    currentStreak,
    bestStreak,
    summits,
    lonePines,
    bestElevation,
    averageElevation: keys.length ? Math.round(elevationSum / keys.length) : 0,
    tiers,
    playedToday,
  };
}
