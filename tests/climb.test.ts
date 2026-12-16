/**
 * The client controller driven against the real server handlers and real
 * content, with a fake clock. This is the end-to-end game loop minus the DOM.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compileContent } from '../src/content/compile';
import { loadContent } from '../src/content/load';
import { route, type ServerContext } from '../server/handlers';
import { noopLog } from '../server/log';
import type { TodayResponse } from '../server/protocol';
import { ApiError, type Api } from '../web/src/api';
import { Climb, PENDING_GRACE_MS, type ClimbEvent } from '../web/src/climb';
import type { ClimbRecord, StoredProgress } from '../web/src/storage';

const { content } = loadContent(resolve(import.meta.dirname, '..', 'content'));
const { bank, catalog } = compileContent(content);

function harness(opts: { latencyMs?: number } = {}) {
  let now = Date.parse('2027-01-04T20:00:00Z');
  const ctx: ServerContext = { bank, catalog, secret: 's', now: () => now, log: noopLog, allowUnverified: true, allowDateOverride: false };
  const latency = opts.latencyMs ?? 0;
  const requests: string[] = [];
  let failNext = false;

  /** Requests resolve only when the test advances the clock past their latency. */
  const queue: Array<{ at: number; run: () => void }> = [];
  const call = <T>(method: string, path: string, body?: unknown): Promise<T> => {
    requests.push(path);
    if (failNext) {
      failNext = false;
      return Promise.reject(new ApiError('network', 'Connection trouble.', 0));
    }
    // The server sees the request when it arrives.
    return new Promise<T>((resolveCall, reject) => {
      const deliver = async () => {
        const res = await route(ctx, method, new URL(path, 'http://x'), body);
        if (res.status >= 400) reject(new ApiError('err', JSON.stringify(res.body), res.status));
        else resolveCall(res.body as T);
      };
      if (latency === 0) void deliver();
      else queue.push({ at: now + latency, run: () => void deliver() });
    });
  };
  const api: Api = {
    today: () => call('GET', '/api/today'),
    start: (r) => call('POST', '/api/start', r),
    answer: (r) => call('POST', '/api/answer', r),
    reveal: (r) => call('POST', '/api/reveal', r),
  };

  const events: ClimbEvent['type'][] = [];
  let progress: StoredProgress | null = null;
  const records: ClimbRecord[] = [];
  const deps = {
    api,
    now: () => now,
    persist: (p: StoredProgress | null) => (progress = p ? structuredClone(p) : null),
    saveRecord: (r: ClimbRecord) => records.push(structuredClone(r)),
    emit: (e: ClimbEvent) => events.push(e.type),
  };

  const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  const advance = async (ms: number) => {
    now += ms;
    const due = queue.filter((q) => q.at <= now);
    const later = queue.filter((q) => q.at > now);
    queue.length = 0;
    queue.push(...later);
    for (const item of due) item.run();
    await flush();
  };

  return {
    api, deps, events, records, requests, flush, advance,
    get progress() { return progress; },
    failNextRequest: () => (failNext = true),
    get now() { return now; },
  };
}

async function todayFor(h: ReturnType<typeof harness>): Promise<TodayResponse> {
  return h.api.today();
}

test('a full climb, every prompt answered, ends at the summit with a reveal', async () => {
  const h = harness();
  const today = await todayFor(h);
  const climb = new Climb(h.deps, { today, deviceId: 'device-123456', relaxed: false });
  await climb.settle();
  assert.equal(climb.phase, 'trailhead');

  const answers = ['flitz', 'polar plunge', 'dr suess', 'pompanoosic', 'muesli'];
  await climb.begin();
  for (const [i, input] of answers.entries()) {
    assert.equal(climb.phase, 'read_in', `prompt ${i}`);
    assert.equal(await climb.submit(input), 'ignored', 'no submits during read-in');
    await h.advance(2_000);
    climb.tick();
    assert.equal(climb.phase, 'answering');
    await h.advance(3_000);
    await climb.submit(input);
    await h.flush();
    if (input === 'dr suess') {
      // A typo fix is shown first and scores only once confirmed (Enter again).
      assert.equal(climb.phase, 'answering');
      assert.equal(climb.suggestion?.canonical, 'Dr. Seuss');
      await climb.submit(climb.suggestion!.canonical);
      await h.flush();
    } else if (climb.suggestion) {
      await climb.submit(climb.suggestion.canonical);
      await h.flush();
    }
    assert.equal(climb.phase, 'stamp', `prompt ${i} (${input})`);
    await climb.next();
    await h.flush();
  }
  assert.equal(climb.phase, 'summit');
  assert.equal(climb.summary.total, 15 + 10 + 10 + 85 + 100);
  assert.equal(h.records.length, 2, 'saved at the summit, then again with the reveal');
  assert.equal(h.records[1]!.reveals?.length, 5);
  assert.equal(h.progress, null, 'progress is cleared once the climb is recorded');
  assert.ok(h.events.includes('summit') && h.events.includes('revealed'));
});

test('double submits while one is in flight are ignored', async () => {
  const h = harness({ latencyMs: 300 });
  const climb = new Climb(h.deps, { today: await (async () => { const p = h.api.today(); await h.advance(300); return p; })(), deviceId: 'device-123456', relaxed: false });
  const begun = climb.begin();
  await h.advance(300);
  await begun;
  await h.advance(2_000);
  climb.tick();
  const answersBefore = h.requests.filter((r) => r === '/api/answer').length;
  const first = climb.submit('blitz');
  assert.equal(await climb.submit('blitz'), 'ignored');
  assert.equal(await climb.submit('foco'), 'ignored');
  assert.equal(climb.submitting, true);
  await h.advance(300);
  await first;
  assert.equal(h.requests.filter((r) => r === '/api/answer').length - answersBefore, 1);
  assert.equal(climb.phase, 'stamp');
  assert.equal(climb.results[0]!.outcome.kind === 'accepted' && climb.results[0]!.outcome.answerId, 'blitz');
});

test('an on-time answer still in flight at the deadline is honored', async () => {
  const h = harness({ latencyMs: 1_500 });
  const todayP = h.api.today();
  await h.advance(1_500);
  const climb = new Climb(h.deps, { today: await todayP, deviceId: 'device-123456', relaxed: false });
  const begun = climb.begin();
  await h.advance(1_500);
  await begun;
  await h.advance(2_000);
  climb.tick();
  await h.advance(24_000); // 1 s left
  const pending = climb.submit('blitz');
  await h.advance(1_200); // past the deadline, response not back yet
  climb.tick();
  assert.equal(climb.phase, 'answering', 'clock holds for the in-flight answer');
  await h.advance(400);
  await pending;
  assert.equal(climb.phase, 'stamp');
  assert.equal(climb.results[0]!.outcome.kind, 'accepted');
});

test('a hung answer is abandoned after the grace period and the prompt times out', async () => {
  const h = harness({ latencyMs: 60_000 });
  const todayP = h.api.today();
  await h.advance(60_000);
  const climb = new Climb(h.deps, { today: await todayP, deviceId: 'device-123456', relaxed: false });
  const begun = climb.begin();
  await h.advance(60_000);
  await begun;
  await h.advance(2_000);
  climb.tick();
  void climb.submit('blitz');
  await h.advance(25_000 + PENDING_GRACE_MS + 1);
  climb.tick();
  assert.equal(climb.phase, 'stamp');
  assert.equal(climb.results[0]!.outcome.kind, 'timeout');
  await h.advance(60_000); // the late response arrives and is ignored
  assert.equal(climb.results.length, 1);
});

test('network failure on an answer is not a miss and can be retried', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: false });
  await climb.begin();
  await h.advance(2_000);
  climb.tick();
  h.failNextRequest();
  await climb.submit('blitz');
  assert.equal(climb.feedback, 'network');
  assert.equal(climb.phase, 'answering');
  if (climb.state.phase === 'answering') assert.equal(climb.state.misses, 0);
  await h.advance(300);
  await climb.submit('blitz');
  assert.equal(climb.phase, 'stamp');
});

test('misses give feedback and keep the clock running; timeouts score zero', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: false });
  await climb.begin();
  await h.advance(2_000);
  climb.tick();
  await climb.submit('narp');
  assert.equal(climb.feedback, 'miss');
  await h.advance(300);
  await climb.submit('fxitz');
  assert.equal(climb.feedback, 'ambiguous');
  await climb.submit('   ');
  assert.equal(climb.feedback, 'invalid');
  await h.advance(25_000);
  climb.tick();
  assert.equal(climb.phase, 'stamp');
  assert.equal(climb.results[0]!.outcome.kind, 'timeout');
  assert.ok(h.events.includes('miss') && h.events.includes('ambiguous') && h.events.includes('timeout'));
});

test('a submit after the deadline cannot score', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: false });
  await climb.begin();
  await h.advance(2_000 + 25_000);
  // No tick happened (background tab); the submit itself must time the prompt out.
  climb.tick();
  assert.equal(await climb.submit('blitz'), 'ignored');
  assert.equal(climb.results[0]!.outcome.kind, 'timeout');
});

test('refreshing mid-prompt resumes with that prompt timed out, and the climb finishes', async () => {
  const h = harness();
  const today = await todayFor(h);
  const first = new Climb(h.deps, { today, deviceId: 'device-123456', relaxed: false });
  await first.begin();
  await h.advance(2_000);
  first.tick();
  await first.submit('blitz');
  await first.next();
  await h.advance(2_000);
  first.tick(); // answering prompt 2, then the page goes away
  const saved = h.progress!;
  assert.equal(saved.saved.inFlight, 1);

  const second = new Climb(h.deps, { today, deviceId: 'device-123456', relaxed: false, resumeFrom: saved });
  await second.settle();
  assert.equal(second.phase, 'stamp');
  assert.equal(second.resumedTimeout, true);
  assert.equal(second.results.length, 2);
  assert.equal(second.results[1]!.outcome.kind, 'timeout');

  for (let i = 2; i < 5; i++) {
    await second.next();
    await h.advance(2_000 + 25_000);
    second.tick();
  }
  await second.next();
  assert.equal(second.phase, 'summit');
  assert.equal(second.record?.reveals?.length, 5, 'tokens survived the refresh, so the reveal works');
});

test('progress for another day or other prompts is ignored', async () => {
  const h = harness();
  const today = await todayFor(h);
  const stale: StoredProgress = {
    dateKey: '2027-01-03', promptIds: today.prompts.map((p) => p.id), relaxed: false, tokens: [],
    saved: { results: [], inFlight: 0 }, prompts: today.prompts, climbNumber: 0,
  };
  const climb = new Climb(h.deps, { today, deviceId: 'device-123456', relaxed: false, resumeFrom: stale });
  assert.equal(climb.phase, 'trailhead');
});

test('a failed start shows an error and can be retried without skipping ahead', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: false });
  h.failNextRequest();
  await climb.begin();
  assert.equal(climb.phase, 'trailhead');
  assert.ok(climb.error);
  await climb.begin();
  assert.equal(climb.phase, 'read_in');
  assert.equal(climb.error, null);
});

test('relaxed timer adds fifteen seconds', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: true });
  await climb.begin();
  await h.advance(2_000);
  climb.tick();
  assert.equal(climb.timeLeft(), 40_000);
  await h.advance(35_000);
  await climb.submit('blitz');
  assert.equal(climb.phase, 'stamp');
});

test('regression: a quick answer right after a miss is not dropped', async () => {
  const h = harness();
  const climb = new Climb(h.deps, { today: await todayFor(h), deviceId: 'device-123456', relaxed: false });
  await climb.begin();
  await h.advance(2_000);
  climb.tick();
  await climb.submit('narp');
  await h.advance(40); // well under any throttle
  await climb.submit('flitz');
  assert.equal(climb.phase, 'stamp');
  assert.equal(climb.results[0]!.outcome.kind === 'accepted' && climb.results[0]!.outcome.answerId, 'flitz');
});
