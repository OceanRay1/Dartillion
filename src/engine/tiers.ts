/**
 * Answer tiers describe who would say your answer.
 * Climb ranks describe how far up Moosilauke your day got you.
 */
export const TIER_IDS = ['prospie', 'tour_guide', 'trippee', 'uga', 'croo', 'lone_pine'] as const;
export type TierId = (typeof TIER_IDS)[number];

/** Tiers an answer can get from the rubric. Lone Pine is designated, never scored. */
export type ScoredTierId = Exclude<TierId, 'lone_pine'>;

export interface TierDef {
  readonly id: TierId;
  readonly label: string;
  readonly points: number;
  /** Block character used in the share text. Taller means rarer. */
  readonly glyph: string;
  /** Who would give this answer. Shown in How to play. */
  readonly blurb: string;
  /** Shown when the tier stamps in. */
  readonly stamp: string;
}

export const TIERS: Readonly<Record<TierId, TierDef>> = Object.freeze({
  prospie: {
    id: 'prospie', label: 'Prospie', points: 10, glyph: '▁',
    blurb: 'Straight off the brochure. The first answer anyone gives.',
    stamp: 'Solid footing.',
  },
  tour_guide: {
    id: 'tour_guide', label: 'Tour Guide', points: 15, glyph: '▂',
    blurb: 'The “fun fact” every tour group hears. Feels clever; everyone says it.',
    stamp: 'Every tour group hears that one.',
  },
  trippee: {
    id: 'trippee', label: 'Trippee', points: 30, glyph: '▃',
    blurb: 'A first-year a few weeks in. Past the obvious, still common.',
    stamp: 'Now you’re on the trail.',
  },
  uga: {
    id: 'uga', label: 'UGA', points: 60, glyph: '▅',
    blurb: 'Your floor’s Undergraduate Advisor. Knows where everything is.',
    stamp: 'UGA-level. Respect.',
  },
  croo: {
    id: 'croo', label: 'Croo', points: 85, glyph: '▇',
    blurb: 'The upperclass insiders who run Trips. True deep cuts.',
    stamp: 'Croo-level. Almost nobody knows that.',
  },
  lone_pine: {
    id: 'lone_pine', label: 'Lone Pine', points: 100, glyph: '█',
    blurb: 'The one answer per prompt we hoped someone would find.',
    stamp: 'The Lone Pine. Nobody else is up here.',
  },
});

export const TIMEOUT_GLYPH = '·';
export const TIMEOUT_MESSAGE = 'The trail’s still there tomorrow.';
export const MAX_TIER_POINTS = TIERS.lone_pine.points;

/**
 * The rarity ladder used for overrides and comparisons.
 * Tour Guide sits beside Prospie: it's common, just mistaken for rare.
 */
export const LADDER: readonly ScoredTierId[] = ['prospie', 'trippee', 'uga', 'croo'];

export function tierPoints(tier: TierId): number {
  return TIERS[tier].points;
}

export function isTierId(value: unknown): value is TierId {
  return typeof value === 'string' && (TIER_IDS as readonly string[]).includes(value);
}

/** Tiers strictly rarer than the given one, rarest last. */
export function rarerTiers(tier: TierId | null): TierId[] {
  const floor = tier === null ? 0 : TIERS[tier].points;
  return TIER_IDS.filter((t) => TIERS[t].points > floor);
}

export interface ClimbRank {
  readonly id: string;
  readonly label: string;
  /** Lowest fraction of the day's max points that earns this rank. */
  readonly minFraction: number;
}

/** Provisional bands; tune after playtesting. Ordered low to high. */
export const CLIMB_RANKS: readonly ClimbRank[] = Object.freeze([
  { id: 'lodj', label: 'Lodj Lounger', minFraction: 0 },
  { id: 'sunriker', label: 'Sunriker', minFraction: 0.2 },
  { id: 'treeline', label: 'Above Treeline', minFraction: 0.36 },
  { id: 'ridge', label: 'Ridge Runner', minFraction: 0.5 },
  { id: 'summit_push', label: 'Summit Push', minFraction: 0.64 },
  { id: 'summit', label: 'Summit', minFraction: 1 },
]);

export function climbRankFor(total: number, maxPoints: number): ClimbRank {
  const fraction = maxPoints <= 0 ? 0 : total / maxPoints;
  let rank = CLIMB_RANKS[0]!;
  for (const candidate of CLIMB_RANKS) {
    // Small epsilon so 0.2 * 500 = 100 lands in Sunriker despite float error.
    if (fraction + 1e-9 >= candidate.minFraction) rank = candidate;
  }
  return rank;
}
