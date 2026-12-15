import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, type TierId } from '../src/engine/tiers';
import type { PromptResult } from '../src/engine/types';
import { computeStats } from '../web/src/stats';
import { STORAGE_KEY, createStore, type ClimbRecord } from '../web/src/storage';
import { fmtCountdown } from '../web/src/copy';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  let failWrites = false;
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failWrites) throw new Error('quota');
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
    raw: map,
    failWrites: () => (failWrites = true),
  };
}

const res = (tier: TierId | null): PromptResult => ({
  promptId: 'p',
  outcome: tier ? { kind: 'accepted', answerId: tier, canonical: tier, tier, points: TIERS[tier].points } : { kind: 'timeout' },
  misses: 0, ambiguous: 0, msToAnswer: null,
});

function record(dateKey: string, tiers: Array<TierId | null>): ClimbRecord {
  const results = tiers.map(res);
  const total = results.reduce((s, r) => s + (r.outcome.kind === 'accepted' ? r.outcome.points : 0), 0);
  return {
    dateKey, climbNumber: 1, prompts: [], results, total, maxPoints: 500,
    elevationFt: Math.round((total / 500) * 4802), rankId: 'lodj', relaxed: false,
    finishedAt: 0, reveals: null, tokens: [],
  };
}

test('store: fresh device gets an id and defaults', () => {
  const backend = memory();
  const store = createStore(backend);
  assert.match(store.data.deviceId, /^[A-Za-z0-9-]{8,64}$/);
  assert.equal(store.data.settings.sound, true);
  assert.equal(store.persistent, true);
  assert.ok(backend.raw.get(STORAGE_KEY));
});

test('store: data survives a reload', () => {
  const backend = memory();
  const a = createStore(backend);
  a.update((d) => (d.records['2027-01-04'] = record('2027-01-04', ['prospie'])));
  const b = createStore(backend);
  assert.equal(b.data.deviceId, a.data.deviceId);
  assert.equal(b.data.records['2027-01-04']!.total, 10);
});

test('store: corrupted or foreign data starts clean instead of crashing', () => {
  assert.equal(createStore(memory({ [STORAGE_KEY]: '{not json' })).data.version, 1);
  assert.equal(createStore(memory({ [STORAGE_KEY]: JSON.stringify({ version: 9 }) })).data.version, 1);
  const s = createStore(memory({ [STORAGE_KEY]: JSON.stringify({ version: 1, deviceId: 'device-123456', records: { x: { bad: true } }, progress: { nope: 1 } }) }));
  assert.equal(s.data.deviceId, 'device-123456');
  assert.deepEqual(s.data.records, {});
  assert.equal(s.data.progress, null);
});

test('store: no storage, or a full one, keeps working in memory', () => {
  const none = createStore(null);
  assert.equal(none.persistent, false);
  none.update((d) => (d.settings.sound = false));
  assert.equal(none.data.settings.sound, false);

  const backend = memory();
  const s = createStore(backend);
  backend.failWrites();
  s.update((d) => (d.settings.relaxed = true));
  assert.equal(s.persistent, false);
  assert.equal(s.data.settings.relaxed, true);
});

test('stats: trail days count consecutive days, and survive until a day is missed', () => {
  const records = {
    '2027-01-01': record('2027-01-01', ['prospie']),
    '2027-01-02': record('2027-01-02', ['croo']),
    '2027-01-03': record('2027-01-03', ['lone_pine', null]),
    '2027-01-05': record('2027-01-05', ['trippee']),
  };
  const onTheFifth = computeStats(records, '2027-01-05');
  assert.equal(onTheFifth.currentStreak, 1);
  assert.equal(onTheFifth.bestStreak, 3);
  assert.equal(onTheFifth.played, 4);
  assert.equal(onTheFifth.lonePines, 1);
  assert.equal(onTheFifth.tiers.timeout, 1);
  assert.equal(onTheFifth.playedToday, true);
  // On the 6th, before playing, yesterday's streak is still alive.
  assert.equal(computeStats(records, '2027-01-06').currentStreak, 1);
  // On the 7th it's broken.
  assert.equal(computeStats(records, '2027-01-07').currentStreak, 0);
  // Records "from the future" (clock changes) are ignored.
  assert.equal(computeStats(records, '2027-01-02').played, 2);
});

test('stats: empty history', () => {
  const s = computeStats({}, '2027-01-04');
  assert.equal(s.played, 0);
  assert.equal(s.currentStreak, 0);
  assert.equal(s.averageElevation, 0);
});

test('countdown format', () => {
  assert.equal(fmtCountdown(3_723_000), '01:02:03');
  assert.equal(fmtCountdown(-5), '00:00:00');
});
