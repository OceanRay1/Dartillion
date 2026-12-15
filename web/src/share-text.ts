/**
 * What a player pastes into the group chat, and the friend challenge that
 * rides along in the link. Pure functions, tested in Node.
 */
import { GAME_CONFIG } from '../../src/engine/config';
import { profileGlyphs } from '../../src/engine/scoring';
import { CLIMB_RANKS } from '../../src/engine/tiers';
import { highestReached } from './landmarks';
import type { ClimbRecord } from './storage';

export interface Challenge {
  ft: number;
  climbNumber: number;
}

export function challengeUrl(base: string, record: ClimbRecord): string {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('vs', String(record.elevationFt));
  url.searchParams.set('c', String(record.climbNumber));
  return url.toString();
}

/** Reads ?vs=&c= safely; anything malformed is ignored. */
export function parseChallenge(search: string): Challenge | null {
  const q = new URLSearchParams(search);
  const ft = Number(q.get('vs'));
  const climbNumber = Number(q.get('c'));
  if (!Number.isInteger(ft) || ft < 0 || ft > GAME_CONFIG.summitFt) return null;
  if (!Number.isInteger(climbNumber) || climbNumber < 1 || climbNumber > 100_000) return null;
  return { ft, climbNumber };
}

export function compareToChallenge(mine: number, theirs: number): string {
  const d = Math.abs(mine - theirs);
  const fmt = (n: number) => n.toLocaleString('en-US');
  if (d === 0) return `Dead even with your friend at ${fmt(theirs)} ft.`;
  return mine > theirs
    ? `You beat your friend’s ${fmt(theirs)} ft by ${fmt(d)} ft.`
    : `${fmt(d)} ft short of your friend’s ${fmt(theirs)} ft.`;
}

export function resultText(record: ClimbRecord, opts: { baseUrl: string; streak: number }): string {
  const rank = CLIMB_RANKS.find((r) => r.id === record.rankId)?.label ?? '';
  const pines = record.results.filter((r) => r.outcome.kind === 'accepted' && r.outcome.tier === 'lone_pine').length;
  const landmark = highestReached(record.elevationFt);
  const lines = [
    `Dartillion #${record.climbNumber} · ${record.elevationFt.toLocaleString('en-US')} ft`,
    profileGlyphs(record.results),
    pines ? `${rank} · ${pines} Lone Pine${pines === 1 ? '' : 's'}` : rank,
  ];
  if (landmark.kind !== 'start' && landmark.kind !== 'rank') lines.push(`Passed: ${landmark.label}`);
  if (opts.streak >= 2) lines.push(`${opts.streak}-day streak`);
  if (record.relaxed) lines.push('relaxed timer');
  lines.push(`Beat my climb: ${challengeUrl(opts.baseUrl, record)}`);
  return lines.join('\n');
}
