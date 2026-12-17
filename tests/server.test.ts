import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compileContent } from '../src/content/compile';
import { climbNumber } from '../src/schedule/dateKey';
import { loadContent } from '../src/content/load';
import { route, type ServerContext } from '../server/handlers';
import { upstashLog, type AnswerLog } from '../server/log';
import type { AnswerResponse, RevealResponse, StartResponse, TodayResponse } from '../server/protocol';
import { signToken, verifyToken } from '../server/token';

const { content } = loadContent(resolve(import.meta.dirname, '..', 'content'));
const { bank, catalog } = compileContent(content);

// 2027-01-08 15:00 in Hanover (EST, UTC-5).
const NOON = Date.parse('2027-01-08T20:00:00Z');

function makeCtx(overrides: Partial<ServerContext> = {}) {
  let now = NOON;
  const logged: string[] = [];
  const log: AnswerLog = {
    async recordAnswer(d, p, a, v) { logged.push(`answer ${d} ${p} ${a} ${v}`); },
    async recordMiss(d, p, i) { logged.push(`miss ${d} ${p} ${i}`); },
  };
  const ctx: ServerContext = {
    bank, catalog, secret: 'test-secret', now: () => now, log,
    allowUnverified: true, allowDateOverride: false, ...overrides,
  };
  return { ctx, logged, advance: (ms: number) => (now += ms), set: (t: number) => (now = t) };
}

const call = (ctx: ServerContext, method: string, path: string, body?: unknown) =>
  route(ctx, method, new URL(path, 'http://x'), body);

const DEVICE = 'device-12345678';

test('tokens sign, verify, and reject tampering', () => {
  const token = signToken({ d: '2027-01-08', i: 0, p: 'LIFE-0001', v: DEVICE, s: 1, r: false }, 'k');
  assert.deepEqual(verifyToken(token, 'k')?.p, 'LIFE-0001');
  assert.equal(verifyToken(token, 'other'), null);
  const [body, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ d: '2027-01-08', i: 0, p: 'LIFE-0001', v: DEVICE, s: 9e15, r: true })).toString('base64url');
  assert.equal(verifyToken(`${forged}.${sig}`, 'k'), null);
  assert.equal(verifyToken(`${body}`, 'k'), null);
  assert.equal(verifyToken(42, 'k'), null);
});

test('today returns prompt text only, for the Hanover date', async () => {
  const { ctx } = makeCtx();
  const res = await call(ctx, 'GET', '/api/today');
  assert.equal(res.status, 200);
  const body = res.body as TodayResponse;
  assert.equal(body.dateKey, '2027-01-08');
  // Counted from the schedule's launch, whatever it is (it moves when the schedule does).
  assert.equal(body.climbNumber, climbNumber('2027-01-08', content.schedule.launch));
  assert.equal(body.prompts.length, 5);
  assert.equal(body.nextResetAt, '2027-01-09T05:00:00.000Z');
  assert.equal(body.config.answerMs, 25_000);
  const text = JSON.stringify(body);
  for (const leak of ['aliases', 'tier', 'blitzmail', 'lonePine', 'answers']) assert.ok(!text.includes(leak), leak);
});

test('a late-evening request still belongs to that Hanover day', async () => {
  const { ctx } = makeCtx({ now: () => Date.parse('2027-01-09T04:30:00Z') }); // 23:30 EST
  assert.equal(((await call(ctx, 'GET', '/api/today')).body as TodayResponse).dateKey, '2027-01-08');
});

test('?date= is ignored unless overrides are allowed', async () => {
  const strict = makeCtx().ctx;
  assert.equal(((await call(strict, 'GET', '/api/today?date=2027-03-01')).body as TodayResponse).dateKey, '2027-01-08');
  const dev = makeCtx({ allowDateOverride: true }).ctx;
  assert.equal(((await call(dev, 'GET', '/api/today?date=2027-03-01')).body as TodayResponse).dateKey, '2027-03-01');
});

test('production rules with no verified prompts give a clear 503', async () => {
  const { ctx } = makeCtx({ allowUnverified: false });
  const res = await call(ctx, 'GET', '/api/today');
  assert.equal(res.status, 503);
  assert.equal((res.body as { error: { code: string } }).error.code, 'no_climb');
});

test('the same date always gets the same prompts', async () => {
  const a = (await call(makeCtx().ctx, 'GET', '/api/today')).body as TodayResponse;
  const b = (await call(makeCtx().ctx, 'GET', '/api/today')).body as TodayResponse;
  assert.deepEqual(a.prompts.map((p) => p.id), b.prompts.map((p) => p.id));
});

async function startPrompt(ctx: ServerContext, index: number, relaxed = false) {
  const res = await call(ctx, 'POST', '/api/start', { dateKey: '2027-01-08', index, deviceId: DEVICE, relaxed });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body as StartResponse).token;
}

test('answer flow: accepted, miss, ambiguous, invalid', async () => {
  const { ctx, advance, logged } = makeCtx();
  const token = await startPrompt(ctx, 0); // LIFE-0001
  advance(2_000 + 3_000);
  const accept = (await call(ctx, 'POST', '/api/answer', { token, input: 'food court' })).body as AnswerResponse;
  assert.deepEqual(accept, { kind: 'accepted', answerId: 'foco', canonical: 'FoCo', tier: 'prospie', points: 10, corrected: false });
  assert.deepEqual((await call(ctx, 'POST', '/api/answer', { token, input: 'narp' })).body, { kind: 'miss' });
  assert.deepEqual((await call(ctx, 'POST', '/api/answer', { token, input: 'fxitz' })).body, { kind: 'ambiguous' });
  assert.deepEqual((await call(ctx, 'POST', '/api/answer', { token, input: '' })).body, { kind: 'invalid', reason: 'empty' });
  assert.deepEqual(logged, [`answer 2027-01-08 LIFE-0001 foco ${DEVICE}`, 'miss 2027-01-08 LIFE-0001 narp']);
});

test('answers after the window plus grace are late', async () => {
  const { ctx, advance } = makeCtx();
  const token = await startPrompt(ctx, 0);
  advance(2_000 + 25_000 + 1_900);
  assert.equal(((await call(ctx, 'POST', '/api/answer', { token, input: 'blitz' })).body as AnswerResponse).kind, 'accepted');
  advance(200);
  assert.deepEqual((await call(ctx, 'POST', '/api/answer', { token, input: 'blitz' })).body, { kind: 'late' });
});

test('relaxed tokens get the longer window', async () => {
  const { ctx, advance } = makeCtx();
  const token = await startPrompt(ctx, 0, true);
  advance(2_000 + 40_000);
  assert.equal(((await call(ctx, 'POST', '/api/answer', { token, input: 'blitz' })).body as AnswerResponse).kind, 'accepted');
});

test('bad tokens, bad indexes and closed days are rejected', async () => {
  const { ctx } = makeCtx();
  assert.equal((await call(ctx, 'POST', '/api/answer', { token: 'nope', input: 'x' })).status, 401);
  assert.equal((await call(ctx, 'POST', '/api/start', { dateKey: '2027-01-08', index: 9, deviceId: DEVICE })).status, 400);
  assert.equal((await call(ctx, 'POST', '/api/start', { dateKey: '2027-01-08', index: 0, deviceId: 'x' })).status, 400);
  assert.equal((await call(ctx, 'POST', '/api/start', { dateKey: '2026-12-01', index: 0, deviceId: DEVICE })).status, 409);
  assert.equal((await call(ctx, 'GET', '/api/nope')).status, 404);
});

test('yesterday’s climb can still be finished just after midnight', async () => {
  const { ctx } = makeCtx({ now: () => Date.parse('2027-01-09T05:10:00Z') }); // 00:10 on the 5th
  assert.equal((await call(ctx, 'POST', '/api/start', { dateKey: '2027-01-08', index: 0, deviceId: DEVICE })).status, 200);
});

test('reveal needs a token for every prompt and never exposes counts', async () => {
  const { ctx, advance: advanceClock } = makeCtx();
  const today = (await call(ctx, 'GET', '/api/today')).body as TodayResponse;
  const tokens: string[] = [];
  for (let i = 0; i < today.prompts.length; i++) tokens.push(await startPrompt(ctx, i));
  const early = await call(ctx, 'POST', '/api/reveal', { dateKey: '2027-01-08', tokens, answers: [null, null, null, null, null] });
  assert.equal(early.status, 403, 'no reveal before the clocks have started');
  advanceClock(2_000);

  const partial = await call(ctx, 'POST', '/api/reveal', { dateKey: '2027-01-08', tokens: tokens.slice(0, 4), answers: [null, null, null, null] });
  assert.equal(partial.status, 400);
  const swapped = await call(ctx, 'POST', '/api/reveal', { dateKey: '2027-01-08', tokens: [tokens[1], tokens[0], ...tokens.slice(2)], answers: [null, null, null, null, null] });
  assert.equal(swapped.status, 403);

  const res = await call(ctx, 'POST', '/api/reveal', { dateKey: '2027-01-08', tokens, answers: ['foco', null, 'not-a-real-id', null, null] });
  assert.equal(res.status, 200);
  const { reveals } = res.body as RevealResponse;
  assert.equal(reveals.length, 5);
  assert.equal(reveals[0]!.yours?.canonical, 'FoCo');
  assert.equal(reveals[1]!.yours, null);
  assert.equal(reveals[2]!.yours, null, 'unknown answer ids are treated as timeouts');
  assert.ok(reveals.every((r) => r.lonePine.canonical));
  // Per-answer data never says how often an answer was picked. (The tier sizes and the
  // player histogram elsewhere in the response are about the bank and the day, not answers.)
  assert.ok(!JSON.stringify(reveals).match(/"(count|share|percent)\w*":/i), "no answer frequency fields");
});

test('upstash log speaks the REST pipeline format', async () => {
  const calls: Array<{ url: string; body: unknown; auth: string | null }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('Authorization') });
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;
  const log = upstashLog('https://redis.example/', 'tok', fakeFetch);
  await log.recordAnswer('2027-01-08', 'LIFE-0001', 'foco', DEVICE);
  await log.recordMiss('2027-01-08', 'LIFE-0001', 'narp');
  assert.equal(calls[0]!.url, 'https://redis.example/pipeline');
  assert.equal(calls[0]!.auth, 'Bearer tok');
  const evalCmd = (calls[0]!.body as unknown[][])[0]!;
  assert.equal(evalCmd[0], 'EVAL');
  assert.deepEqual(evalCmd.slice(2, 7), [2, 'd:2027-01-08:LIFE-0001', 'c:2027-01-08:LIFE-0001', DEVICE, 'foco']);
  assert.deepEqual((calls[1]!.body as unknown[][])[0], ['LPUSH', 'm:2027-01-08:LIFE-0001', 'narp']);
});

test('a failing log never breaks an answer', async () => {
  const broken: AnswerLog = { recordAnswer: () => Promise.reject(new Error('down')), recordMiss: () => Promise.reject(new Error('down')) };
  const { ctx, advance } = makeCtx({ log: broken });
  const token = await startPrompt(ctx, 0);
  advance(3_000);
  assert.equal(((await call(ctx, 'POST', '/api/answer', { token, input: 'blitz' })).body as AnswerResponse).kind, 'accepted');
});

test('guess limiter: excessive guesses per prompt are refused', async () => {
  const { createLimiter, MAX_ATTEMPTS_PER_PROMPT } = await import('../server/limiter');
  const { ctx, advance } = makeCtx({ limiter: createLimiter() });
  const token = await startPrompt(ctx, 0);
  advance(2_500);
  for (let i = 0; i < MAX_ATTEMPTS_PER_PROMPT; i++) {
    assert.equal((await call(ctx, 'POST', '/api/answer', { token, input: 'narp' })).status, 200);
  }
  assert.equal((await call(ctx, 'POST', '/api/answer', { token, input: 'blitz' })).status, 429, 'cap reached');
  // A different prompt has its own budget.
  const other = await startPrompt(ctx, 1);
  advance(2_500);
  assert.equal((await call(ctx, 'POST', '/api/answer', { token: other, input: 'snow sculpture' })).status, 200);
});

test('today sends each prompt’s short hint; answers carry the content’s own reveal line', async () => {
  const JAN6 = Date.parse('2027-01-06T20:00:00Z');
  const { ctx } = makeCtx({ now: () => JAN6 });
  const today = (await call(ctx, 'GET', '/api/today')).body as TodayResponse;
  const place = today.prompts.find((p) => p.id === 'PLACE-0001');
  assert.ok(place, 'PLACE-0001 is on the 2027-01-06 climb');
  assert.equal(place.hint, 'Dining halls, cafés and restaurants in Hanover.');
  assert.ok(!JSON.stringify(today).includes('roast'), 'roasts never ship in /today');

  const index = today.prompts.findIndex((p) => p.id === 'PLACE-0001');
  const token = signToken({ d: '2027-01-06', i: index, p: 'PLACE-0001', v: DEVICE, s: JAN6 - 3_000, r: false }, ctx.secret);
  const foco = (await call(ctx, 'POST', '/api/answer', { token, input: 'foco' })).body as AnswerResponse;
  assert.equal(foco.kind, 'accepted');
  if (foco.kind === 'accepted') assert.equal(foco.roast, 'You named the place you already ate at three times today.');

  // An answer with no line of its own gets none from the server; the client picks a tier line.
  const pavilion = (await call(ctx, 'POST', '/api/answer', { token, input: 'the pavilion' })).body as AnswerResponse;
  assert.equal(pavilion.kind, 'accepted');
  if (pavilion.kind === 'accepted') assert.equal(pavilion.roast, undefined);
});
