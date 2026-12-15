/**
 * Offline-only: once real answer counts exist, blend them with the bank's
 * estimate and propose tier changes. Nothing here runs in a request, and its
 * output is a proposal for an editor, never an automatic change.
 */
import type { ScoredTierId, TierId } from '../engine/tiers';

/** Expected share of correct answers for each estimated tier. */
export const PRIOR_SHARE: Readonly<Record<TierId, number>> = Object.freeze({
  prospie: 0.15,
  tour_guide: 0.06,
  trippee: 0.05,
  croo: 0.015,
  rauner: 0.004,
  lone_pine: 0.004,
});

export const EMPIRICAL = Object.freeze({
  /** Weight of the prior, in pseudo-answers. */
  pseudoCount: 100,
  /** Accepted answers a prompt needs before proposals are made. */
  minResponses: 300,
  prospie: 0.12,
  trippee: 0.03,
  croo: 0.008,
  tourGuide: 0.04,
});

export function priorShares(tiers: Readonly<Record<string, TierId>>): Record<string, number> {
  const raw = Object.entries(tiers).map(([id, tier]) => [id, PRIOR_SHARE[tier]] as const);
  const sum = raw.reduce((s, [, v]) => s + v, 0) || 1;
  return Object.fromEntries(raw.map(([id, v]) => [id, v / sum]));
}

export function smoothedShares(
  prior: Readonly<Record<string, number>>,
  counts: Readonly<Record<string, number>>,
  pseudoCount = EMPIRICAL.pseudoCount,
): Record<string, number> {
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const out: Record<string, number> = {};
  for (const id of Object.keys(prior)) {
    out[id] = ((counts[id] ?? 0) + pseudoCount * (prior[id] ?? 0)) / (total + pseudoCount);
  }
  return out;
}

export function empiricalTier(share: number, hasFunFact: boolean): ScoredTierId {
  if (hasFunFact && share >= EMPIRICAL.tourGuide) return 'tour_guide';
  if (share >= EMPIRICAL.prospie) return 'prospie';
  if (share >= EMPIRICAL.trippee) return 'trippee';
  if (share >= EMPIRICAL.croo) return 'croo';
  return 'rauner';
}

export interface RetierProposal {
  answerId: string;
  from: TierId;
  to: ScoredTierId;
  share: number;
}

export function proposeRetier(input: {
  tiers: Readonly<Record<string, TierId>>;
  funFact: ReadonlySet<string>;
  counts: Readonly<Record<string, number>>;
}): { responses: number; proposals: RetierProposal[] } {
  const responses = Object.values(input.counts).reduce((s, n) => s + n, 0);
  if (responses < EMPIRICAL.minResponses) return { responses, proposals: [] };
  const shares = smoothedShares(priorShares(input.tiers), input.counts);
  const proposals: RetierProposal[] = [];
  for (const [answerId, from] of Object.entries(input.tiers)) {
    if (from === 'lone_pine') continue;
    const share = shares[answerId] ?? 0;
    const to = empiricalTier(share, input.funFact.has(answerId));
    if (to !== from) proposals.push({ answerId, from, to, share });
  }
  return { responses, proposals };
}
