import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, climbNumber, dateKeyFor, daysBetween, isDateKey, nextResetAt, startOfDay } from '../src/schedule/dateKey';
import { checkComposition, fnv1a, selectChallenge, type PromptMeta } from '../src/schedule/select';

test('date keys follow Hanover time, not UTC', () => {
  // 03:30 UTC on Jan 5 is 22:30 on Jan 4 in Hanover (EST).
  assert.equal(dateKeyFor(Date.parse('2027-01-05T03:30:00Z')), '2027-01-04');
  assert.equal(dateKeyFor(Date.parse('2027-01-05T05:00:00Z')), '2027-01-05');
  // Summer: EDT is UTC-4.
  assert.equal(dateKeyFor(Date.parse('2027-07-01T03:59:59Z')), '2027-06-30');
  assert.equal(dateKeyFor(Date.parse('2027-07-01T04:00:00Z')), '2027-07-01');
});

test('reset instants across daylight saving changes', () => {
  // Spring forward is 2027-03-14; midnight that morning is still EST.
  assert.equal(nextResetAt(Date.parse('2027-03-13T20:00:00Z')).toISOString(), '2027-03-14T05:00:00.000Z');
  assert.equal(nextResetAt(Date.parse('2027-03-14T12:00:00Z')).toISOString(), '2027-03-15T04:00:00.000Z');
  // Fall back is 2027-11-07; midnight that morning is still EDT.
  assert.equal(nextResetAt(Date.parse('2027-11-06T12:00:00Z')).toISOString(), '2027-11-07T04:00:00.000Z');
  assert.equal(nextResetAt(Date.parse('2027-11-07T12:00:00Z')).toISOString(), '2027-11-08T05:00:00.000Z');
  assert.equal(startOfDay('2027-01-04').toISOString(), '2027-01-04T05:00:00.000Z');
});

test('date arithmetic and climb numbers', () => {
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(daysBetween('2027-01-04', '2027-07-03'), 180);
  assert.equal(climbNumber('2027-01-04', '2027-01-04'), 1);
  assert.equal(climbNumber('2027-01-18', '2027-01-04'), 15);
  assert.equal(isDateKey('2027-02-30'), false);
  assert.equal(isDateKey('2027-02-28'), true);
});

const meta = (id: string, family: PromptMeta['family'], slots: number[], shape: PromptMeta['shape'] = 'recall'): PromptMeta =>
  ({ id, family, slots, shape, status: 'verified' });

const pool: PromptMeta[] = [
  meta('LIFE-0001', 'life', [1, 2]),
  meta('LIFE-0002', 'life', [1]),
  meta('TRAD-0001', 'trad', [2, 3]),
  meta('PEOP-0001', 'people', [3]),
  meta('UV-0001', 'hanover', [4]),
  meta('OUT-0001', 'out', [4, 5]),
  meta('WORD-0001', 'word', [5], 'wordplay'),
  meta('HIST-0001', 'history', [3, 5], 'lateral'),
];

test('the schedule wins when it has the date', () => {
  const s = selectChallenge({ dateKey: '2027-01-04', schedule: [{ date: '2027-01-04', prompts: ['X', 'Y'] }], prompts: pool });
  assert.deepEqual(s, { dateKey: '2027-01-04', promptIds: ['X', 'Y'], source: 'schedule' });
});

test('fallback is deterministic, fills every slot, and keeps families distinct', () => {
  const a = selectChallenge({ dateKey: '2027-02-01', schedule: [], prompts: pool });
  const b = selectChallenge({ dateKey: '2027-02-01', schedule: [], prompts: [...pool].reverse() });
  assert.deepEqual(a, b);
  assert.equal(a.source, 'fallback');
  assert.equal(a.promptIds.length, 5);
  const families = a.promptIds.map((id) => pool.find((p) => p.id === id)!.family);
  assert.equal(new Set(families).size, 5);
  const metas = new Map(pool.map((p) => [p.id, p]));
  assert.deepEqual(checkComposition(a.promptIds, metas).filter((i) => i.level === 'error'), []);
});

test('fallback prefers never-run prompts and honors cooldowns', () => {
  const s = selectChallenge({
    dateKey: '2027-03-01',
    schedule: [],
    prompts: pool,
    lastRun: { 'LIFE-0001': '2027-02-20' },
  });
  assert.ok(!s.promptIds.includes('LIFE-0001'), 'ran 9 days ago');
  assert.ok(s.promptIds.includes('LIFE-0002'));
});

test('fallback only uses allowed statuses', () => {
  const drafts = pool.map((p) => ({ ...p, status: 'draft' as const }));
  assert.throws(() => selectChallenge({ dateKey: '2027-03-01', schedule: [], prompts: drafts }));
  assert.equal(selectChallenge({ dateKey: '2027-03-01', schedule: [], prompts: drafts, allowedStatuses: ['draft'] }).promptIds.length, 5);
});

test('composition rules', () => {
  const metas = new Map(pool.map((p) => [p.id, p]));
  const codes = (ids: string[]) => checkComposition(ids, metas).map((i) => i.code);
  assert.deepEqual(codes(['LIFE-0001', 'TRAD-0001', 'PEOP-0001', 'UV-0001', 'WORD-0001']), []);
  assert.ok(codes(['LIFE-0001', 'LIFE-0002', 'PEOP-0001', 'UV-0001', 'WORD-0001']).includes('family'));
  assert.ok(codes(['PEOP-0001', 'TRAD-0001', 'LIFE-0001', 'UV-0001', 'WORD-0001']).includes('slot'));
  assert.ok(codes(['LIFE-0001', 'TRAD-0001', 'PEOP-0001', 'UV-0001', 'OUT-0001']).includes('shape'));
  assert.ok(codes(['LIFE-0001']).includes('count'));
});

test('fnv1a is stable', () => {
  assert.equal(fnv1a(''), 0x811c9dc5);
  assert.equal(fnv1a('dartillion'), fnv1a('dartillion'));
  assert.notEqual(fnv1a('a'), fnv1a('b'));
});
