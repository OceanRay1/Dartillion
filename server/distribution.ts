/**
 * Today's score distribution for the summit histogram. Each day starts from
 * an estimated, right-skewed curve, worked out from how common that day's answers
 * are, and every finished climb (once per device) shifts it toward reality.
 */
import { tierPoints, type TierId } from '../src/engine/tiers';
import type { BankPrompt } from '../src/validate/bank';

export const BIN = 25;
export const MAX = 500;
export const BINS = MAX / BIN;
/** The estimate counts as this many imaginary players, so a few real climbs nudge it rather than replace it. */
export const PRIOR_PLAYERS = 120;

/**
 * How often a typical player lands on each tier, relative to the others.
 * Counted once per tier that has answers, not once per answer: a bank with
 * 500 Croo answers doesn't make an average player 500 times likelier to find one.
 */
const TIER_WEIGHT: Record<TierId, number> = { prospie: 6, tour_guide: 3, trippee: 5, uga: 3, croo: 1.2, lone_pine: 0.15 };
/** Share of prompts a typical player answers in time. */
const ANSWER_RATE = 0.85;

export function priorFor(prompts: BankPrompt[]): { mean: number; sd: number } {
  let mean = 0;
  let variance = 0;
  for (const p of prompts) {
    const tiers = new Set(Object.values(p.answers).map((a) => a.tier));
    let w = 0;
    let m = 0;
    let m2 = 0;
    for (const t of tiers) {
      const wt = TIER_WEIGHT[t];
      const pts = tierPoints(t);
      w += wt;
      m += wt * pts;
      m2 += wt * pts * pts;
    }
    const e = w ? m / w : 20;
    const e2 = w ? m2 / w : 400;
    const pe = ANSWER_RATE * e;
    mean += pe;
    variance += ANSWER_RATE * e2 - pe * pe;
  }
  return { mean, sd: Math.max(25, Math.sqrt(variance)) };
}

/**
 * The estimate as a right-skewed curve (a gamma distribution with the same
 * mean and spread): most climbers bunch up low, a long tail reaches toward
 * the summit, the way real score distributions look.
 */
export function priorBins(mean: number, sd: number, players = PRIOR_PLAYERS): number[] {
  const mu = Math.max(BIN, Math.min(MAX - BIN, mean));
  const spread = sd * 1.25; // players differ more than the per-prompt maths alone suggests
  const k = Math.max(1.5, (mu * mu) / (spread * spread)); // shape; ≥ 1.5 keeps the curve at 0 at the origin
  const theta = mu / k; // scale
  const pdf = Array.from({ length: BINS }, (_, i) => {
    const x = i * BIN + BIN / 2;
    return Math.exp((k - 1) * Math.log(x) - x / theta);
  });
  const peak = Math.max(...pdf);
  const norm = pdf.map((v) => v / (peak || 1));
  const sum = norm.reduce((a, b) => a + b, 0) || 1;
  return norm.map((v) => (v / sum) * players);
}

export function binOf(points: number): number {
  return Math.max(0, Math.min(BINS - 1, Math.floor(points / BIN)));
}

/** Share of players below `points`, counting half of the player's own bin. */
export function percentile(bins: number[], points: number): number {
  const total = bins.reduce((a, b) => a + b, 0);
  if (!total) return 50;
  const b = binOf(points);
  const below = bins.slice(0, b).reduce((a, c) => a + c, 0) + bins[b]! / 2;
  return Math.round((below / total) * 100);
}

export interface ScoreStore {
  /** Records one finished climb; repeat calls from the same device are ignored. */
  record(dateKey: string, device: string, points: number): Promise<void>;
  /** Real climbs per bin. */
  bins(dateKey: string): Promise<number[]>;
}

export function memoryScores(): ScoreStore {
  const days = new Map<string, { seen: Set<string>; bins: number[] }>();
  const day = (d: string) => {
    let v = days.get(d);
    if (!v) days.set(d, (v = { seen: new Set(), bins: new Array<number>(BINS).fill(0) }));
    return v;
  };
  return {
    async record(d, device, points) {
      const v = day(d);
      if (v.seen.has(device)) return;
      v.seen.add(device);
      v.bins[binOf(points)]! += 1;
    },
    async bins(d) {
      return [...day(d).bins];
    },
  };
}

export function upstashScores(url: string, token: string, fetchImpl: typeof fetch = fetch): ScoreStore {
  const base = url.replace(/\/$/, '');
  const run = async (cmds: Array<Array<string | number>>) => {
    const res = await fetchImpl(`${base}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
    if (!res.ok) throw new Error(`Upstash responded ${res.status}`);
    return (await res.json()) as Array<{ result: unknown }>;
  };
  const TTL = 60 * 60 * 24 * 120;
  return {
    async record(d, device, points) {
      const [added] = await run([['SADD', `sd:${d}`, device], ['EXPIRE', `sd:${d}`, TTL]]);
      if (added?.result !== 1) return;
      await run([['HINCRBY', `sb:${d}`, String(binOf(points)), 1], ['EXPIRE', `sb:${d}`, TTL]]);
    },
    async bins(d) {
      const [r] = await run([['HGETALL', `sb:${d}`]]);
      const flat = (r?.result as string[] | null) ?? [];
      const out = new Array<number>(BINS).fill(0);
      for (let i = 0; i + 1 < flat.length; i += 2) out[Number(flat[i])] = Number(flat[i + 1]);
      return out;
    },
  };
}
