/**
 * The one function the answer API calls. Pure: give it a compiled prompt and
 * raw input, get a verdict. Never reveals anything about other answers.
 */
import { rejectKeyOf } from '../content/negatives';
import { matchInput, type MatchStage } from '../answers/matcher';
import { GAME_CONFIG } from '../engine/config';
import { tierPoints, type TierId } from '../engine/tiers';
import type { Verdict } from '../engine/types';
import type { BankPrompt } from './bank';

export type CheckResult =
  | {
      kind: 'accepted';
      answerId: string;
      canonical: string;
      tier: TierId;
      points: number;
      matchedBy: MatchStage;
      /** True when typo tolerance did the matching, so the UI should say "Read as". */
      corrected: boolean;
    }
  /** `rejected`: a notAnswer or a word from the question itself; final, never judged. */
  | { kind: 'miss'; rejected?: true }
  | { kind: 'ambiguous' }
  | { kind: 'invalid'; reason: 'empty' | 'too_long' };

export function checkAnswer(prompt: BankPrompt, input: string, maxLength = GAME_CONFIG.maxInputLength): CheckResult {
  if (input.length > maxLength) return { kind: 'invalid', reason: 'too_long' };
  // Not-answers and words from the question itself never score, however they'd match.
  if (prompt.rejects?.length && prompt.rejects.includes(rejectKeyOf(input))) return { kind: 'miss', rejected: true };
  const result = matchInput(prompt.index, input);
  switch (result.kind) {
    case 'empty':
      return { kind: 'invalid', reason: 'empty' };
    case 'miss':
      return { kind: 'miss' };
    case 'ambiguous':
      return { kind: 'ambiguous' };
    case 'match': {
      const answer = prompt.answers[result.answerId];
      if (!answer) return { kind: 'miss' };
      return {
        kind: 'accepted',
        answerId: result.answerId,
        canonical: answer.canonical,
        tier: answer.tier,
        points: tierPoints(answer.tier),
        matchedBy: result.stage,
        corrected: result.stage === 'fuzzy' || result.stage === 'sounds',
      };
    }
  }
}

export function toVerdict(result: CheckResult): Verdict {
  return result.kind === 'accepted'
    ? { kind: 'accepted', answerId: result.answerId, canonical: result.canonical, tier: result.tier, points: result.points }
    : { kind: result.kind };
}
