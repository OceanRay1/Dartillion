/**
 * The summit reveal for one prompt: your answer, the Lone Pine and its fact,
 * and a few rarer answers you might have known. Built only from the bank's
 * pre-chosen samples, so it never exposes counts or the full answer set.
 */
import { TIERS, TIMEOUT_MESSAGE, rarerTiers, type TierId } from '../engine/tiers';
import type { PromptResult } from '../engine/types';
import type { BankPrompt, RevealSource } from './bank';

export interface PromptReveal {
  promptId: string;
  yours: { canonical: string; tier: TierId; points: number } | null;
  message: string;
  lonePine: { canonical: string; detail?: string; fact: string; sources: RevealSource[]; foundIt: boolean };
  rarer: Array<{ tier: TierId; canonical: string }>;
}

const MAX_RARER = 3;

export function buildReveal(prompt: BankPrompt, result: PromptResult): PromptReveal {
  const accepted = result.outcome.kind === 'accepted' ? result.outcome : null;
  const yourTier = accepted?.tier ?? null;
  const yourId = accepted?.answerId ?? null;

  const rarer: PromptReveal['rarer'] = [];
  for (const tier of rarerTiers(yourTier)) {
    if (tier === 'lone_pine' || tier === 'tour_guide') continue; // Lone Pine has its own row; Tour Guide isn't a step up.
    const sample = prompt.reveal.samples[tier]?.find((s) => s.answerId !== yourId);
    if (sample) rarer.push({ tier, canonical: sample.canonical });
    if (rarer.length >= MAX_RARER) break;
  }

  const lp = prompt.reveal.lonePine;
  return {
    promptId: prompt.id,
    yours: accepted ? { canonical: accepted.canonical, tier: accepted.tier, points: accepted.points } : null,
    message: accepted ? TIERS[accepted.tier].stamp : TIMEOUT_MESSAGE,
    lonePine: {
      canonical: lp.canonical,
      ...(lp.detail ? { detail: lp.detail } : {}),
      fact: lp.fact,
      sources: lp.sources,
      foundIt: yourId === lp.answerId,
    },
    rarer,
  };
}
