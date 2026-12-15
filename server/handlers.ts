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
  /** Accept ?date= on /api/today (local play and tests only). */
  allowDateOverride: boolean;
  config?: GameConfig;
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
    return challengeFor(ctx.bank, dateKey, { allowUnverified: ctx.allowUnverified });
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
      return { id, text: text.text, ...(text.scope ? { scope: text.scope } : {}) };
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
  if (!isOnTime({ startedAt: claims.s, submittedAt: Math.max(now, claims.s), relaxed: claims.r, config })) {
    return ok({ kind: 'late' } satisfies AnswerResponse);
  }
  const prompt = ctx.bank.prompts[claims.p];
  if (!prompt) return fail(500, 'missing_prompt', 'Today’s climb is misconfigured.');
  const result = checkAnswer(prompt, input as string, config.maxInputLength);

  let res: AnswerResponse;
  switch (result.kind) {
    case 'accepted':
      await bestEffort(ctx.log.recordAnswer(claims.d, claims.p, result.answerId, claims.v));
      res = { kind: 'accepted', answerId: result.answerId, canonical: result.canonical, tier: result.tier, points: result.points, corrected: result.corrected };
      break;
    case 'miss':
      await bestEffort(ctx.log.recordMiss(claims.d, claims.p, (input as string).trim()));
      res = { kind: 'miss' };
      break;
    case 'ambiguous':
      res = { kind: 'ambiguous' };
      break;
    case 'invalid':
      res = { kind: 'invalid', reason: result.reason };
      break;
  }
  return ok(res, { 'Cache-Control': 'no-store' });
}

export function reveal(ctx: ServerContext, body: Record<string, unknown>): ApiResult {
  const dateKey = body.dateKey;
  if (typeof dateKey !== 'string' || !isDateKey(dateKey)) return fail(400, 'bad_date', 'That date isn’t valid.');
  const c = challenge(ctx, dateKey);
  const tokens = body.tokens;
  const answers = body.answers;
  if (!Array.isArray(tokens) || !Array.isArray(answers) || tokens.length !== c.promptIds.length || answers.length !== c.promptIds.length) {
    return fail(400, 'incomplete', 'Finish every prompt to see the reveal.');
  }
  let device: string | null = null;
  const reveals = c.promptIds.map((promptId, i) => {
    const claims = verifyToken(tokens[i], ctx.secret);
    if (!claims || claims.d !== dateKey || claims.i !== i || claims.p !== promptId) {
      return fail(403, 'not_played', 'Finish every prompt to see the reveal.');
    }
    if (device !== null && claims.v !== device) fail(403, 'not_played', 'Finish every prompt to see the reveal.');
    device = claims.v;
    const prompt = ctx.bank.prompts[promptId]!;
    const answerId = answers[i];
    const bankAnswer = typeof answerId === 'string' ? prompt.answers[answerId] : undefined;
    const result: PromptResult = {
      promptId,
      outcome: bankAnswer && typeof answerId === 'string'
        ? { kind: 'accepted', answerId, canonical: bankAnswer.canonical, tier: bankAnswer.tier, points: tierPoints(bankAnswer.tier) }
        : { kind: 'timeout' },
      misses: 0,
      ambiguous: 0,
      msToAnswer: null,
    };
    return buildReveal(prompt, result);
  });
  const res: RevealResponse = { reveals };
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
        return reveal(ctx, json);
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
