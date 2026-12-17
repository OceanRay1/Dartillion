/**
 * Named points on the climb, like Krillion's depth markers. Rank landmarks
 * sit exactly where the climb ranks begin; the rest are jokes about who
 * would make it that far. Only the summit's height is a real-world fact.
 */
import { GAME_CONFIG } from '../../src/engine/config';
import { CLIMB_RANKS } from '../../src/engine/tiers';

export interface Landmark {
  ft: number;
  label: string;
  kind: 'start' | 'rank' | 'flavor' | 'summit';
}

const RANK_LABELS: Record<string, string> = {
  sunriker: 'Sunrikers catch their breath',
  treeline: 'Above treeline',
  ridge: 'Out on the ridge',
  summit_push: 'The summit push',
};

const FLAVOR: Array<[number, string]> = [
  [0.1, 'Trippees stop for gorp'],
  [0.28, 'Prospies turn back'],
  [0.43, 'Tour guides stop walking backwards'],
  [0.57, 'Only UGAs know this trail'],
  [0.82, 'Croo-only from here'],
];

const ft = (fraction: number) => Math.round(fraction * GAME_CONFIG.summitFt);

export const LANDMARKS: readonly Landmark[] = [
  { ft: 0, label: 'Trailhead at the Lodj', kind: 'start' as const },
  ...CLIMB_RANKS.filter((r) => r.minFraction > 0 && r.minFraction < 1).map((r) => ({
    ft: ft(r.minFraction),
    label: RANK_LABELS[r.id] ?? r.label,
    kind: 'rank' as const,
  })),
  ...FLAVOR.map(([f, label]) => ({ ft: ft(f), label, kind: 'flavor' as const })),
  { ft: GAME_CONFIG.summitFt, label: 'Moosilauke summit, 4,802 ft', kind: 'summit' as const },
].sort((a, b) => a.ft - b.ft);

const rankAt = (id: string) => CLIMB_RANKS.find((r) => r.id === id)?.minFraction ?? 0;

/**
 * The five painted zones of the mountain, bottom to top. The first four begin
 * exactly where climb ranks begin; the summit cone starts at the Croo landmark.
 */
export const ZONES: ReadonlyArray<{ id: string; name: string; fraction: number; line: string }> = [
  { id: 'lodj', name: 'Lodj woods', fraction: 0, line: 'Trailhead at the Lodj' },
  { id: 'spruce', name: 'Spruce-fir', fraction: rankAt('sunriker'), line: RANK_LABELS.sunriker! },
  { id: 'krummholz', name: 'Krummholz', fraction: rankAt('treeline'), line: RANK_LABELS.treeline! },
  { id: 'ridge', name: 'The ridge', fraction: rankAt('ridge'), line: RANK_LABELS.ridge! },
  { id: 'summit', name: 'Summit cone', fraction: 0.82, line: 'Croo-only from here' },
];

/** Index of the zone an elevation fraction falls in. */
export function zoneAt(fraction: number): number {
  let z = 0;
  ZONES.forEach((zone, i) => {
    if (fraction >= zone.fraction) z = i;
  });
  return z;
}

/** Landmarks crossed when climbing from `from` (exclusive) to `to` (inclusive). */
export function passed(from: number, to: number): Landmark[] {
  return LANDMARKS.filter((l) => l.ft > from && l.ft <= to);
}

/** The next landmark above an elevation, or null at the summit. */
export function nextAbove(at: number): Landmark | null {
  return LANDMARKS.find((l) => l.ft > at) ?? null;
}

/** The highest landmark at or below an elevation. */
export function highestReached(at: number): Landmark {
  return [...LANDMARKS].reverse().find((l) => l.ft <= at) ?? LANDMARKS[0]!;
}
