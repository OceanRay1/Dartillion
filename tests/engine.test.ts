import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, resume, snapshot, type GameState } from '../src/engine/machine';
import { elevationFt, profileGlyphs, shareText, summarize } from '../src/engine/scoring';
import { TIERS, climbRankFor, rarerTiers, type TierId } from '../src/engine/tiers';
import type { PromptResult, Verdict } from '../src/engine/types';

const accept = (tier: TierId, id: string = tier): Verdict => ({ kind: 'accepted', answerId: id, canonical: id, tier, points: TIERS[tier].points });
const result = (tier: TierId | null, id: string = 'p'): PromptResult => ({
  promptId: id,
  outcome: tier ? { kind: 'accepted', answerId: tier, canonical: tier, tier, points: TIERS[tier].points } : { kind: 'timeout' },
  misses: 0,
  ambiguous: 0,
  msToAnswer: tier ? 1000 : null,
});

test('tier ladder points and glyphs', () => {
  assert.deepEqual(
    (['prospie', 'tour_guide', 'trippee', 'croo', 'rauner', 'lone_pine'] as const).map((t) => TIERS[t].points),
    [10, 15, 30, 60, 85, 100],
  );
  assert.deepEqual(rarerTiers('croo'), ['rauner', 'lone_pine']);
  assert.equal(rarerTiers(null).length, 6);
});

test('elevation maps a perfect day onto the 4,802 ft summit', () => {
  assert.equal(elevationFt(500, 500), 4802);
  assert.equal(elevationFt(0, 500), 0);
  assert.equal(elevationFt(285, 500), 2737);
  assert.equal(elevationFt(999, 500), 4802, 'clamped');
});

test('climb ranks by share of max', () => {
  const label = (total: number) => climbRankFor(total, 500).label;
  assert.equal(label(0), 'Lodj Lounger');
  assert.equal(label(99), 'Lodj Lounger');
  assert.equal(label(100), 'Sunriker');
  assert.equal(label(180), 'Above Treeline');
  assert.equal(label(250), 'Ridge Runner');
  assert.equal(label(320), 'Summit Push');
  assert.equal(label(499), 'Summit Push');
  assert.equal(label(500), 'Summit');
});

test('summary and share text', () => {
  const results = [result('trippee'), result('croo'), result('lone_pine'), result('prospie'), result('rauner')];
  const s = summarize(results);
  assert.equal(s.total, 285);
  assert.equal(s.lonePines, 1);
  assert.equal(s.bestTier, 'lone_pine');
  assert.equal(profileGlyphs(results), '▃▅█▁▇');
  assert.equal(shareText({ climbNumber: 14, results }), 'Dartillion #14 · 2,737 ft\n▃▅█▁▇\nRidge Runner');
  const withTimeout = [result(null), result('prospie')];
  assert.equal(profileGlyphs(withTimeout), '·▁');
  assert.match(shareText({ climbNumber: 2, results: withTimeout, promptCount: 2, relaxed: true }), /relaxed timer$/);
});

const ids = ['A', 'B', 'C'];
const game = createGame({ promptIds: ids, readInMs: 2000, answerMs: 25000, minSubmitIntervalMs: 250 });

test('full climb: read-in, misses, accept, next, summit', () => {
  let s: GameState = game.reduce(game.initial, { type: 'START', now: 0 });
  assert.equal(s.phase, 'read_in');
  // Submits during read-in are ignored.
  assert.equal(game.reduce(s, { type: 'SUBMIT', now: 500, verdict: accept('croo') }), s);
  s = game.reduce(s, { type: 'TICK', now: 2100 });
  assert.equal(s.phase, 'answering');
  if (s.phase !== 'answering') throw new Error();
  assert.equal(s.startedAt, 2000, 'clock starts when read-in ends, not at the tick');
  assert.equal(s.deadline, 27000);

  s = game.reduce(s, { type: 'SUBMIT', now: 3000, verdict: { kind: 'miss' } });
  s = game.reduce(s, { type: 'SUBMIT', now: 3100, verdict: { kind: 'miss' } }); // throttled
  s = game.reduce(s, { type: 'SUBMIT', now: 4000, verdict: { kind: 'ambiguous' } });
  if (s.phase !== 'answering') throw new Error();
  assert.equal(s.misses, 1);
  assert.equal(s.ambiguous, 1);
  assert.equal(s.feedback, 'ambiguous');

  s = game.reduce(s, { type: 'SUBMIT', now: 9000, verdict: accept('croo') });
  assert.equal(s.phase, 'stamp');
  if (s.phase !== 'stamp') throw new Error();
  assert.deepEqual(s.results[0], {
    promptId: 'A',
    outcome: { kind: 'accepted', answerId: 'croo', canonical: 'croo', tier: 'croo', points: 60 },
    misses: 1,
    ambiguous: 1,
    msToAnswer: 7000,
  });

  for (const id of ['B', 'C']) {
    s = game.reduce(s, { type: 'NEXT', now: 10_000 });
    s = game.reduce(s, { type: 'TICK', now: 12_000 });
    s = game.reduce(s, { type: 'SUBMIT', now: 13_000, verdict: accept('prospie', id) });
  }
  s = game.reduce(s, { type: 'NEXT', now: 14_000 });
  assert.equal(s.phase, 'summit');
  if (s.phase !== 'summit') throw new Error();
  assert.equal(summarize(s.results, 3).total, 80);
});

test('timeouts: by tick, and by a late submit', () => {
  let s = game.reduce(game.initial, { type: 'START', now: 0 });
  s = game.reduce(s, { type: 'TICK', now: 2000 });
  s = game.reduce(s, { type: 'TICK', now: 26_999 });
  assert.equal(s.phase, 'answering');
  s = game.reduce(s, { type: 'TICK', now: 27_000 });
  assert.equal(s.phase, 'stamp');
  if (s.phase !== 'stamp') throw new Error();
  assert.equal(s.results[0]!.outcome.kind, 'timeout');

  s = game.reduce(s, { type: 'NEXT', now: 30_000 });
  s = game.reduce(s, { type: 'TICK', now: 32_000 });
  s = game.reduce(s, { type: 'SUBMIT', now: 57_000, verdict: accept('lone_pine') });
  if (s.phase !== 'stamp') throw new Error();
  assert.equal(s.results[1]!.outcome.kind, 'timeout', 'an accept at the deadline is too late');
});

test('a tick long after read-in skips straight to timeout', () => {
  let s = game.reduce(game.initial, { type: 'START', now: 0 });
  s = game.reduce(s, { type: 'TICK', now: 60_000 });
  assert.equal(s.phase, 'stamp');
});

test('zero read-in starts the clock immediately', () => {
  const g = createGame({ promptIds: ['X'], readInMs: 0, answerMs: 1000 });
  const s = g.reduce(g.initial, { type: 'START', now: 5 });
  assert.equal(s.phase, 'answering');
});

test('refresh mid-prompt counts that prompt as a timeout', () => {
  let s = game.reduce(game.initial, { type: 'START', now: 0 });
  s = game.reduce(s, { type: 'TICK', now: 2000 });
  s = game.reduce(s, { type: 'SUBMIT', now: 3000, verdict: accept('trippee') });
  s = game.reduce(s, { type: 'NEXT', now: 4000 });
  const saved = snapshot(s); // read_in on prompt B
  assert.deepEqual(saved.inFlight, 1);
  const restored = resume({ promptIds: ids, readInMs: 2000, answerMs: 25000 }, saved);
  assert.equal(restored.phase, 'stamp');
  if (restored.phase !== 'stamp') throw new Error();
  assert.equal(restored.results.length, 2);
  assert.equal(restored.results[1]!.outcome.kind, 'timeout');
  assert.equal(restored.results[1]!.promptId, 'B');
});

test('resume between prompts and after finishing', () => {
  const opts = { promptIds: ids, readInMs: 2000, answerMs: 25000 };
  assert.equal(resume(opts, { results: [], inFlight: null }).phase, 'trailhead');
  assert.equal(resume(opts, { results: [result('prospie', 'A')], inFlight: null }).phase, 'stamp');
  assert.equal(resume(opts, { results: ids.map((id) => result('prospie', id)), inFlight: null }).phase, 'summit');
  const lastInFlight = resume(opts, { results: [result('prospie', 'A'), result('prospie', 'B')], inFlight: 2 });
  assert.equal(lastInFlight.phase, 'summit');
});

test('createGame rejects bad prompt lists', () => {
  assert.throws(() => createGame({ promptIds: [], readInMs: 0, answerMs: 1 }));
  assert.throws(() => createGame({ promptIds: ['A', 'A'], readInMs: 0, answerMs: 1 }));
});
