/**
 * The four API endpoints as pure functions of (context, request). The local
 * server and the Vercel functions are thin adapters around `route`.
 */
import { GAME_CONFIG, type GameConfig } from '../src/engine/config';
import { tierPoints } from '../src/engine/tiers';
import type { PromptResult } from '../src/engine/types';
import { addDays, dateKeyFor, isDateKey, nextResetAt } from '../src/schedule/dateKey';
import type { PublicCatalog, ServerBank } from '../src/validate/bank';
import { checkAnswer } from '../src/validate/check';
import { buildReveal } from '../src/validate/reveal';
import { isOnTime } from '../src/validate/timing';
import { challengeFor, type Challenge } from './challenge';
import { bestEffort, type AnswerLog } from './log';
import type { Limiter } from './limiter';
import { PRIOR_PLAYERS, percentile, priorBins, priorFor, type ScoreStore } from './distribution';
import { TIER_IDS } from '../src/engine/tiers';
import type { AnswerBankView } from './protocol';
import { compactKey, normalizeKey } from '../src/answers/normalize';
import { matchInput } from '../src/answers/matcher';
import { judgeAnswer, type Judgment } from './ai/judge';
import type { Llm } from './ai/llm';
import type { JudgmentStore } from './ai/store';
import type {
  AnswerResponse,
  ErrorResponse,
  RevealResponse,
  StartResponse,
  TodayResponse,
} from './protocol';
import { signToken, verifyToken, type StartClaims } from './token';

export interface ServerContext {
  bank: ServerBank;
  catalog: PublicCatalog;
  secret: string;
  now: () => number;
  log: AnswerLog;
  /** Serve sourced and draft prompts (local play, previews). */
  allowUnverified: boolean;
  /** Lowest prompt status served (verified, sourced or draft). */
  minStatus?: 'verified' | 'sourced' | 'draft';
  /** Accept ?date= on /api/today (local play and tests only). */
  allowDateOverride: boolean;
  config?: GameConfig;
  /** Per-prompt attempt limiter; omitted in tests that don't need it. */
  limiter?: Limiter;
  /** Finished-climb scores for the summit histogram. */
  scores?: ScoreStore;
  /** AI fallback for answers the curated bank doesn't have. */
  judge?: { llm: Llm; store: JudgmentStore; model: string; timeoutMs: number };
}

export interface ApiResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const fail = (status: number, code: string, message: string): never => {
  throw new HttpError(status, code, message);
};

const ok = (body: unknown, headers?: Record<string, string>): ApiResult => ({ status: 200, body, ...(headers ? { headers } : {}) });

function cfg(ctx: ServerContext): GameConfig {
  return ctx.config ?? GAME_CONFIG;
}

function challenge(ctx: ServerContext, dateKey: string): Challenge {
  try {
    return challengeFor(ctx.bank, dateKey, { allowUnverified: ctx.allowUnverified, ...(ctx.minStatus ? { minStatus: ctx.minStatus } : {}) });
  } catch {
    return fail(503, 'no_climb', 'No climb is ready for today yet. Check back soon.');
  }
}

/** A climb stays playable until a little after the next midnight. */
function assertPlayableDate(ctx: ServerContext, dateKey: unknown): string {
  if (typeof dateKey !== 'string' || !isDateKey(dateKey)) fail(400, 'bad_date', 'That date isn’t valid.');
  if (ctx.allowDateOverride) return dateKey as string;
  const today = dateKeyFor(ctx.now(), cfg(ctx).timeZone);
  if (dateKey !== today && dateKey !== addDays(today, -1)) fail(409, 'stale_climb', 'That climb has closed. Today’s is ready.');
  return dateKey as string;
}

export function today(ctx: ServerContext, query: URLSearchParams): ApiResult {
  const config = cfg(ctx);
  const requested = query.get('date');
  const dateKey = ctx.allowDateOverride && requested && isDateKey(requested) ? requested : dateKeyFor(ctx.now(), config.timeZone);
  const c = challenge(ctx, dateKey);
  const body: TodayResponse = {
    dateKey,
    climbNumber: c.climbNumber,
    nextResetAt: nextResetAt(ctx.now(), config.timeZone).toISOString(),
    contentHash: ctx.bank.contentHash,
    config: {
      promptsPerDay: c.promptIds.length,
      readInMs: config.readInMs,
      answerMs: config.answerMs,
      relaxedExtraMs: config.relaxedExtraMs,
      maxInputLength: config.maxInputLength,
      minSubmitIntervalMs: config.minSubmitIntervalMs,
      summitFt: config.summitFt,
    },
    prompts: c.promptIds.map((id) => {
      const text = ctx.catalog.prompts[id];
      if (!text) return fail(500, 'missing_prompt', 'Today’s climb is misconfigured.');
      return { id, text: text.text, ...(text.scope ? { scope: text.scope } : {}), ...(text.hint ? { hint: text.hint } : {}) };
    }),
  };
  return ok(body, { 'Cache-Control': 'no-store' });
}

const DEVICE = /^[A-Za-z0-9-]{8,64}$/;

export function start(ctx: ServerContext, body: Record<string, unknown>): ApiResult {
  const dateKey = assertPlayableDate(ctx, body.dateKey);
  const index = body.index;
  const deviceId = body.deviceId;
  const c = challenge(ctx, dateKey);
  if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= c.promptIds.length) {
    fail(400, 'bad_index', 'That prompt isn’t part of this climb.');
  }
  if (typeof deviceId !== 'string' || !DEVICE.test(deviceId)) fail(400, 'bad_device', 'Missing device id.');
  const claims: StartClaims = {
    d: dateKey,
    i: index as number,
    p: c.promptIds[index as number]!,
    v: deviceId as string,
    // The client shows a read-in before its clock starts; so does the token.
    s: ctx.now() + cfg(ctx).readInMs,
    r: body.relaxed === true,
  };
  const res: StartResponse = { token: signToken(claims, ctx.secret) };
  return ok(res);
}

function claimsFor(ctx: ServerContext, token: unknown): StartClaims {
  const claims = verifyToken(token, ctx.secret);
  if (!claims) return fail(401, 'bad_token', 'That prompt’s clock couldn’t be verified. Reload to continue.');
  const c = challenge(ctx, claims.d);
  if (c.promptIds[claims.i] !== claims.p) fail(409, 'content_changed', 'Today’s climb changed. Reload to continue.');
  return claims;
}

export async function answer(ctx: ServerContext, body: Record<string, unknown>): Promise<ApiResult> {
  const claims = claimsFor(ctx, body.token);
  const input = body.input;
  if (typeof input !== 'string') fail(400, 'bad_input', 'Answers are text.');
  const config = cfg(ctx);
  const now = ctx.now();
  if (now < claims.s - 1_500) fail(409, 'too_early', 'The clock hasn’t started yet.');
  if (ctx.limiter && !ctx.limiter.allow((body.token as string).slice(-43))) {
    fail(429, 'too_many', 'Slow down a little.');
  }
  if (!isOnTime({ startedAt: claims.s, submittedAt: Math.max(now, claims.s), relaxed: claims.r, config })) {
    return ok({ kind: 'late' } satisfies AnswerResponse);
  }
  const prompt = ctx.bank.prompts[claims.p];
  if (!prompt) return fail(500, 'missing_prompt', 'Today’s climb is misconfigured.');
  const result = checkAnswer(prompt, input as string, config.maxInputLength);

  let res: AnswerResponse;
  switch (result.kind) {
    case 'accepted':
      // Krillion-style: show a typo fix and let the player confirm it by
      // submitting again. Nothing is scored or logged until they do. Only
      // clients that send `confirm: true` get this, so older tabs and tests
      // keep the old one-step behaviour.
      if (body.confirm === true && needsConfirm(prompt, input as string, result.answerId)) {
        res = { kind: 'suggest', canonical: result.canonical };
        break;
      }
      await bestEffort(ctx.log.recordAnswer(claims.d, claims.p, result.answerId, claims.v));
      res = { kind: 'accepted', answerId: result.answerId, canonical: result.canonical, tier: result.tier, points: result.points, corrected: result.corrected };
      break;
    case 'miss': {
      // A rejected input (notAnswers, or a word from the question) is final: the judge
      // never gets a second look, or it could accept what the content forbids.
      const judged = result.rejected ? null : await judgeMiss(ctx, claims.p, prompt, input as string);
      if (judged) {
        await bestEffort(ctx.log.recordAnswer(claims.d, claims.p, judged.answerId, claims.v));
        res = judged;
      } else {
        await bestEffort(ctx.log.recordMiss(claims.d, claims.p, (input as string).trim()));
        res = { kind: 'miss' };
      }
      break;
    }
    case 'ambiguous':
      res = { kind: 'ambiguous' };
      break;
    case 'invalid':
      res = { kind: 'invalid', reason: result.reason };
      break;
  }
  // An answer-specific reveal line, when the content has one.
  const roast = res.kind === 'accepted' ? prompt.roasts?.[res.answerId] : undefined;
  if (res.kind === 'accepted' && roast) res = { ...res, roast };
  return ok(res, { 'Cache-Control': 'no-store' });
}

/**
 * True when the input only reached its answer by typo tolerance or the
 * sound-alike rule, so the player should see what it will become. Case,
 * punctuation, spacing, word order and listed nicknames never ask.
 */
function needsConfirm(
  prompt: NonNullable<ServerContext['bank']['prompts'][string]>,
  input: string,
  answerId: string,
): boolean {
  const m = matchInput(prompt.index, input);
  if (m.kind !== 'match' || m.answerId !== answerId) return false;
  if (m.stage !== 'fuzzy' && m.stage !== 'sounds') return false;
  // Resubmitting the canonical name must land on the same answer, or the
  // player could never confirm it; in that rare case just accept as before.
  const canonical = prompt.answers[answerId]?.canonical;
  if (!canonical) return false;
  const back = matchInput(prompt.index, canonical);
  return back.kind === 'match' && back.answerId === answerId;
}

/**
 * A miss against the curated bank goes to the AI judge (once per distinct
 * guess; the verdict is stored so everyone gets the same answer and score).
 * Any failure or timeout is simply a miss and is not stored, so it can be
 * judged again later.
 */
async function judgeMiss(
  ctx: ServerContext,
  promptId: string,
  prompt: NonNullable<ServerContext['bank']['prompts'][string]>,
  input: string,
): Promise<Extract<AnswerResponse, { kind: 'accepted' }> | null> {
  const judge = ctx.judge;
  if (!judge) return null;
  const key = compactKey(normalizeKey(input));
  if (key.length < 2 || key.length > 60) return null;
  let verdict: Judgment | null = null;
  try {
    verdict = await judge.store.get(promptId, key);
    if (!verdict) {
      const text = ctx.catalog.prompts[promptId];
      const examples = Object.values(prompt.answers).slice(0, 25).map((a) => ({ canonical: a.canonical, tier: a.tier }));
      const fresh = await judgeAnswer(judge.llm, { promptId, text: text?.text ?? '', scope: text?.scope, examples }, input, {
        model: judge.model,
        timeoutMs: judge.timeoutMs,
        now: new Date(ctx.now()),
      });
      verdict = await judge.store.putIfAbsent(promptId, key, fresh);
    }
  } catch (e) {
    console.warn(`Judge unavailable for ${promptId}: ${(e as Error).message}`);
    return null;
  }
  if (!verdict.valid || verdict.status === 'revoked') return null;
  // The judge may recognize a spelling of an answer we already have.
  const known = matchInput(prompt.index, verdict.canonical);
  if (known.kind === 'match') {
    const a = prompt.answers[known.answerId]!;
    return { kind: 'accepted', answerId: known.answerId, canonical: a.canonical, tier: a.tier, points: tierPoints(a.tier), corrected: true };
  }
  return { kind: 'accepted', answerId: verdict.answerId, canonical: verdict.canonical, tier: verdict.tier, points: tierPoints(verdict.tier), corrected: false, judged: true };
}

export async function reveal(ctx: ServerContext, body: Record<string, unknown>): Promise<ApiResult> {
  const dateKey = body.dateKey;
  if (typeof dateKey !== 'string' || !isDateKey(dateKey)) return fail(400, 'bad_date', 'That date isn’t valid.');
  const c = challenge(ctx, dateKey);
  const tokens = body.tokens;
  const answers = body.answers;
  if (!Array.isArray(tokens) || !Array.isArray(answers) || tokens.length !== c.promptIds.length || answers.length !== c.promptIds.length) {
    return fail(400, 'incomplete', 'Finish every prompt to see the reveal.');
  }
  let device: string | null = null;
  let total = 0;
  // Answers the AI judge accepted aren't in the bank; look them up first.
  const judged = await Promise.all(c.promptIds.map(async (promptId, i) => {
    const id = answers[i];
    if (typeof id !== 'string' || !id.startsWith('ai-') || !ctx.judge) return null;
    try {
      return await ctx.judge.store.byAnswerId(promptId, id);
    } catch {
      return null;
    }
  }));
  const reveals = c.promptIds.map((promptId, i) => {
    const claims = verifyToken(tokens[i], ctx.secret);
    if (!claims || claims.d !== dateKey || claims.i !== i || claims.p !== promptId) {
      return fail(403, 'not_played', 'Finish every prompt to see the reveal.');
    }
    if (device !== null && claims.v !== device) fail(403, 'not_played', 'Finish every prompt to see the reveal.');
    // Every prompt's clock must have started: no peeking before playing.
    if (ctx.now() < claims.s) fail(403, 'not_played', 'Finish every prompt to see the reveal.');
    device = claims.v;
    const prompt = ctx.bank.prompts[promptId]!;
    const answerId = answers[i];
    const fromJudge = judged[i];
    const bankAnswer = typeof answerId === 'string'
      ? prompt.answers[answerId] ?? (fromJudge && fromJudge.status !== 'revoked' ? { canonical: fromJudge.canonical, tier: fromJudge.tier } : undefined)
      : undefined;
    const result: PromptResult = {
      promptId,
      outcome: bankAnswer && typeof answerId === 'string'
        ? { kind: 'accepted', answerId, canonical: bankAnswer.canonical, tier: bankAnswer.tier, points: tierPoints(bankAnswer.tier) }
        : { kind: 'timeout' },
      misses: 0,
      ambiguous: 0,
      msToAnswer: null,
    };
    total += result.outcome.kind === 'accepted' ? result.outcome.points : 0;
    return buildReveal(prompt, result);
  });

  // Every accepted answer per tier, for the "see every answer" view. Hidden ones count but aren't listed.
  const banks: AnswerBankView[] = c.promptIds.map((promptId) => {
    const all = Object.values(ctx.bank.prompts[promptId]!.answers);
    return {
      total: all.length,
      tiers: TIER_IDS.map((tier) => {
        const inTier = all.filter((a) => a.tier === tier);
        return { tier, count: inTier.length, answers: inTier.filter((a) => !a.hidden).map((a) => a.canonical).sort((x, y) => x.localeCompare(y)) };
      }).filter((t) => t.count > 0),
    };
  });

  // Today's distribution: an estimate from the day's answers, shifted by real climbs.
  const prior = priorFor(c.promptIds.map((p) => ctx.bank.prompts[p]!));
  let real = new Array<number>(20).fill(0);
  if (ctx.scores && device) {
    await bestEffort(ctx.scores.record(dateKey as string, device, total));
    try {
      real = await ctx.scores.bins(dateKey as string);
    } catch {
      /* the estimate alone is fine */
    }
  }
  const combined = priorBins(prior.mean, prior.sd, PRIOR_PLAYERS).map((v, i) => v + (real[i] ?? 0));
  const res: RevealResponse = {
    reveals,
    banks,
    distribution: {
      binSize: 25,
      max: 500,
      bins: combined.map((v) => Math.round(v * 10) / 10),
      players: real.reduce((a, b) => a + b, 0),
      percentile: percentile(combined, total),
      points: total,
    },
  };
  return ok(res, { 'Cache-Control': 'no-store' });
}

/** Dispatch by method and path. Never throws; errors become JSON. */
export async function route(
  ctx: ServerContext,
  method: string,
  url: URL,
  body: unknown,
): Promise<ApiResult> {
  try {
    const json = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    switch (`${method} ${url.pathname}`) {
      case 'GET /api/today':
        return today(ctx, url.searchParams);
      case 'POST /api/start':
        return start(ctx, json);
      case 'POST /api/answer':
        return await answer(ctx, json);
      case 'POST /api/reveal':
        return await reveal(ctx, json);
      default:
        return { status: 404, body: { error: { code: 'not_found', message: 'No such endpoint.' } } satisfies ErrorResponse };
    }
  } catch (e) {
    if (e instanceof HttpError) {
      return { status: e.status, body: { error: { code: e.code, message: e.message } } satisfies ErrorResponse };
    }
    console.error(e);
    return { status: 500, body: { error: { code: 'server_error', message: 'Something went wrong on our end.' } } satisfies ErrorResponse };
  }
}
