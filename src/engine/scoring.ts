import { GAME_CONFIG } from './config';
import { CLIMB_RANKS, MAX_TIER_POINTS, TIERS, TIMEOUT_GLYPH, climbRankFor, type ClimbRank, type TierId } from './tiers';
import type { PromptResult } from './types';

export function pointsOf(result: PromptResult): number {
  return result.outcome.kind === 'accepted' ? result.outcome.points : 0;
}

export function maxPointsFor(promptCount: number): number {
  return promptCount * MAX_TIER_POINTS;
}

/** A perfect day lands exactly on the summit. */
export function elevationFt(total: number, maxPoints: number, summitFt = GAME_CONFIG.summitFt): number {
  if (maxPoints <= 0) return 0;
  const clamped = Math.min(Math.max(total, 0), maxPoints);
  return Math.round((clamped / maxPoints) * summitFt);
}

export interface ClimbSummary {
  total: number;
  maxPoints: number;
  elevationFt: number;
  rank: ClimbRank;
  lonePines: number;
  timeouts: number;
  /** Rarest tier landed today, or null if every prompt timed out. */
  bestTier: TierId | null;
}

export function summarize(results: readonly PromptResult[], promptCount = GAME_CONFIG.promptsPerDay): ClimbSummary {
  const maxPoints = maxPointsFor(promptCount);
  let total = 0;
  let lonePines = 0;
  let timeouts = 0;
  let bestTier: TierId | null = null;
  for (const result of results) {
    if (result.outcome.kind === 'timeout') {
      timeouts += 1;
      continue;
    }
    total += result.outcome.points;
    if (result.outcome.tier === 'lone_pine') lonePines += 1;
    if (bestTier === null || TIERS[result.outcome.tier].points > TIERS[bestTier].points) {
      bestTier = result.outcome.tier;
    }
  }
  return {
    total,
    maxPoints,
    elevationFt: elevationFt(total, maxPoints),
    rank: climbRankFor(total, maxPoints),
    lonePines,
    timeouts,
    bestTier,
  };
}

export function profileGlyphs(results: readonly PromptResult[]): string {
  return results
    .map((r) => (r.outcome.kind === 'accepted' ? TIERS[r.outcome.tier].glyph : TIMEOUT_GLYPH))
    .join('');
}

export interface ShareOptions {
  climbNumber: number;
  results: readonly PromptResult[];
  promptCount?: number;
  relaxed?: boolean;
}

/** Spoiler-free share text. Never includes answers. */
export function shareText(options: ShareOptions): string {
  const summary = summarize(options.results, options.promptCount);
  const feet = summary.elevationFt.toLocaleString('en-US');
  const lines = [
    `Dartillion #${options.climbNumber} · ${feet} ft`,
    profileGlyphs(options.results),
    summary.rank.label,
  ];
  if (options.relaxed) lines.push('relaxed timer');
  return lines.join('\n');
}

export { CLIMB_RANKS };
