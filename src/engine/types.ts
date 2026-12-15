import type { TierId } from './tiers';

/** What the answer checker concluded about one submission. */
export type Verdict =
  | { kind: 'accepted'; answerId: string; canonical: string; tier: TierId; points: number }
  | { kind: 'miss' }
  | { kind: 'ambiguous' }
  | { kind: 'invalid' };

/** How one prompt ended. */
export type Outcome =
  | { kind: 'accepted'; answerId: string; canonical: string; tier: TierId; points: number }
  | { kind: 'timeout' };

export interface PromptResult {
  promptId: string;
  outcome: Outcome;
  /** Submissions that matched nothing. */
  misses: number;
  /** Submissions that were too close to two answers. */
  ambiguous: number;
  /** Time from the clock starting to the accepted submit; null on timeout. */
  msToAnswer: number | null;
}
