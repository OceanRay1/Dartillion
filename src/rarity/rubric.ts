/**
 * The launch-time rarity estimate. Every answer lists salience signals;
 * the signals sum to a score and the score maps to a tier. Editors document
 * evidence, the engine computes the tier, so a tier can't drift from its
 * rationale.
 */
import { LADDER, type ScoredTierId, type TierId } from '../engine/tiers';

export interface SignalDef {
  readonly weight: number;
  readonly label: string;
  readonly description: string;
}

export const SIGNALS = {
  everyday: { weight: 4, label: 'Everyday', description: 'A typical undergrad encounters or uses it every week.' },
  signature: { weight: 4, label: 'Signature', description: 'The defining example of this category; the first thing most people picture.' },
  famous_outside: { weight: 4, label: 'Famous outside', description: 'Widely known outside Dartmouth.' },
  orientation: { weight: 3, label: 'Taught on arrival', description: 'Actively taught to new students during Trips or orientation.' },
  admissions: { weight: 3, label: 'Admissions staple', description: 'Featured prominently in official material aimed at prospective students.' },
  campus_famous: { weight: 2, label: 'Campus-famous', description: 'Most current students would recognize it.' },
  known_outside: { weight: 2, label: 'Known outside', description: 'Recognizable outside Dartmouth to people who follow the field.' },
  glossary: { weight: 1, label: 'Glossary', description: 'Documented in a student-written guide, orientation glossary or folklore collection.' },
  media_staple: { weight: 1, label: 'Media staple', description: 'Appears in most press coverage of the topic.' },
  dictionary: { weight: 3, label: 'Dictionary word', description: 'Added mechanically from a dictionary; held at Trippee until frequency data exists.' },
  regional: { weight: 1, label: 'Regional', description: 'Known around the Upper Valley or New Hampshire.' },
  fun_fact: { weight: 0, label: '“Fun fact”', description: 'Commonly presented as surprising trivia; the obvious “clever” pick.' },
  niche: { weight: -1, label: 'Niche', description: 'Attested, but known or used by a minority of students.' },
  subculture: { weight: -2, label: 'Subculture', description: 'Known mostly inside one group: a team, club, house or major.' },
  off_prompt: { weight: -2, label: 'Off-prompt', description: 'Valid, but not what most players think of for this category.' },
  hard_to_spot: { weight: -2, label: 'Hard to spot', description: 'Valid but hard to produce in 25 seconds: unusual spelling, long name, lateral leap.' },
  dated: { weight: -2, label: 'Dated', description: 'No longer held, standing or in common use.' },
  archival: { weight: -3, label: 'Archival', description: 'Mostly documented in archives or decades-old student press.' },
} as const satisfies Record<string, SignalDef>;

export type SignalId = keyof typeof SIGNALS;
export const SIGNAL_IDS = Object.keys(SIGNALS) as SignalId[];

/** Score thresholds, checked top-down. Below `croo` is Rauner Regular. */
export const TIER_THRESHOLDS = Object.freeze({ prospie: 6, trippee: 3, croo: 1 });
/** A fun_fact answer becomes Tour Guide once it's at least this common. */
export const TOUR_GUIDE_MIN_SCORE = 2;

export function rubricScore(signals: readonly SignalId[]): number {
  return signals.reduce((sum, s) => sum + SIGNALS[s].weight, 0);
}

export interface TierEstimate {
  tier: ScoredTierId;
  score: number;
  /** One line explaining the arithmetic, for the tier report. */
  explanation: string;
}

export function estimateTier(signals: readonly SignalId[]): TierEstimate {
  const score = rubricScore(signals);
  const parts = signals.map((s) => `${s} ${SIGNALS[s].weight >= 0 ? '+' : ''}${SIGNALS[s].weight}`).join(', ');
  const explain = (tier: ScoredTierId, why: string): TierEstimate => ({
    tier,
    score,
    explanation: `${parts} = ${score}; ${why}`,
  });

  if (signals.includes('fun_fact') && score >= TOUR_GUIDE_MIN_SCORE) {
    return explain('tour_guide', `fun_fact with score ≥ ${TOUR_GUIDE_MIN_SCORE}`);
  }
  if (score >= TIER_THRESHOLDS.prospie) return explain('prospie', `≥ ${TIER_THRESHOLDS.prospie}`);
  if (score >= TIER_THRESHOLDS.trippee) return explain('trippee', `≥ ${TIER_THRESHOLDS.trippee}`);
  if (score >= TIER_THRESHOLDS.croo) return explain('croo', `≥ ${TIER_THRESHOLDS.croo}`);
  return explain('rauner', `< ${TIER_THRESHOLDS.croo}`);
}

export interface TierOverride {
  tier: ScoredTierId;
  reason: string;
}

export interface ResolvedTier {
  estimate: TierEstimate;
  final: TierId;
  source: 'rubric' | 'override' | 'lone_pine';
}

export function resolveTier(input: {
  signals: readonly SignalId[];
  override?: TierOverride | undefined;
  isLonePine: boolean;
}): ResolvedTier {
  const estimate = estimateTier(input.signals);
  if (input.isLonePine) return { estimate, final: 'lone_pine', source: 'lone_pine' };
  if (input.override) return { estimate, final: input.override.tier, source: 'override' };
  return { estimate, final: estimate.tier, source: 'rubric' };
}

/**
 * Rungs between two tiers on the rarity ladder. Tour Guide counts as the
 * Prospie rung. Used to keep overrides to one step.
 */
export function ladderDistance(a: ScoredTierId, b: ScoredTierId): number {
  const rung = (t: ScoredTierId) => LADDER.indexOf(t === 'tour_guide' ? 'prospie' : t);
  return Math.abs(rung(a) - rung(b));
}
