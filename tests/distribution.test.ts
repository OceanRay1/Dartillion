import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compileContent } from '../src/content/compile';
import { loadContent } from '../src/content/load';
import { BINS, memoryScores, percentile, priorBins, priorFor } from '../server/distribution';
import { route, type ServerContext } from '../server/handlers';
import { noopLog } from '../server/log';
import type { RevealResponse, StartResponse } from '../server/protocol';

const { bank, catalog } = compileContent(loadContent(resolve(import.meta.dirname, '..', 'content')).content);

test('the estimate is a bell curve from how common the day’s answers are', () => {
  const day = ['LIFE-0001', 'TRAD-0001', 'PEOP-0001', 'UV-0001', 'WORD-0001'].map((p) => bank.prompts[p]!);
  const { mean, sd } = priorFor(day);
  assert.ok(mean > 50 && mean < 300, `mean ${mean}`);
  assert.ok(sd >= 25);
  const bins = priorBins(mean, sd, 120);
  assert.equal(bins.length, BINS);
  assert.ok(Math.abs(bins.reduce((a, b) => a + b, 0) - 120) < 1e-6);
  assert.equal(percentile(bins, 0) < 10, true);
  assert.equal(percentile(bins, 500) > 90, true);
});

test('each device counts once per day', async () => {
  const s = memoryScores();
  await s.record('2027-01-08', 'dev-a', 200);
  await s.record('2027-01-08', 'dev-a', 480);
  await s.record('2027-01-08', 'dev-b', 210);
  assert.equal((await s.bins('2027-01-08'))[8], 2);
  assert.equal((await s.bins('2027-01-08')).reduce((a, b) => a + b, 0), 2);
});

test('the reveal carries the distribution and every listable answer by tier', async () => {
  let now = Date.parse('2027-01-08T20:00:00Z');
  const ctx: ServerContext = { bank, catalog, secret: 's', now: () => now, log: noopLog, allowUnverified: true, allowDateOverride: false, scores: memoryScores() };
  const call = (path: string, body: unknown) => route(ctx, 'POST', new URL(path, 'http://x'), body);
  const tokens: string[] = [];
  for (let i = 0; i < 5; i++) tokens.push(((await call('/api/start', { dateKey: '2027-01-08', index: i, deviceId: 'device-12345678' })).body as StartResponse).token);
  now += 3_000;
  const res = (await call('/api/reveal', { dateKey: '2027-01-08', tokens, answers: ['blitz', null, null, null, null] })).body as RevealResponse;
  assert.equal(res.distribution!.points, 10);
  assert.equal(res.distribution!.players, 1);
  assert.equal(res.distribution!.bins.length, BINS);
  const life = res.banks![0]!;
  assert.equal(life.total, Object.keys(bank.prompts['LIFE-0001']!.answers).length);
  const listed = life.tiers.flatMap((t) => t.answers);
  assert.ok(listed.includes('blitz'));
  assert.ok(!listed.includes('ship'), 'answers kept out of reveals are counted but not listed');
  assert.equal(life.tiers.reduce((a, t) => a + t.count, 0), life.total);
});

test('the estimate is skewed: peak left of the middle, long tail toward the summit', () => {
  const b = priorBins(140, 55);
  const peak = b.indexOf(Math.max(...b));
  assert.ok(peak < b.length / 2, `peak bin ${peak} is in the lower half`);
  const left = b.slice(0, peak).reduce((x, y) => x + y, 0);
  const right = b.slice(peak + 1).reduce((x, y) => x + y, 0);
  assert.ok(right > left, 'more climbers above the peak than below it (a right tail)');
  assert.ok(b[0]! < Math.max(...b) * 0.2, 'few people score almost nothing');
  assert.ok(Math.abs(b.reduce((x, y) => x + y, 0) - 120) < 1e-6, 'still worth 120 imaginary players');
});
