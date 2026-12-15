import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, type TierId } from '../src/engine/tiers';
import { LANDMARKS, highestReached, nextAbove, passed } from '../web/src/landmarks';
import { compareToChallenge, parseChallenge, resultText } from '../web/src/share-text';
import type { ClimbRecord } from '../web/src/storage';

const rec = (tiers: Array<TierId | null>, relaxed = false): ClimbRecord => {
  const results = tiers.map((t) => ({
    promptId: 'p', misses: 0, ambiguous: 0, msToAnswer: null,
    outcome: t ? { kind: 'accepted' as const, answerId: t, canonical: t, tier: t, points: TIERS[t].points } : { kind: 'timeout' as const },
  }));
  const total = results.reduce((s, r) => s + (r.outcome.kind === 'accepted' ? r.outcome.points : 0), 0);
  return { dateKey: '2027-01-04', climbNumber: 14, prompts: [], results, total, maxPoints: 500, elevationFt: Math.round((total / 500) * 4802), rankId: 'treeline', relaxed, finishedAt: 0, reveals: null, tokens: [] };
};

test('landmarks: ordered, ranks at rank thresholds, summit at 4,802', () => {
  const fts = LANDMARKS.map((l) => l.ft);
  assert.deepEqual(fts, [...fts].sort((a, b) => a - b));
  assert.equal(LANDMARKS.at(-1)!.ft, 4802);
  assert.ok(LANDMARKS.some((l) => l.kind === 'rank' && l.ft === Math.round(0.36 * 4802) && l.label === 'Above treeline'));
  assert.deepEqual(passed(0, 960).map((l) => l.label), ['Trippees stop for gorp', 'Sunrikers catch their breath']);
  assert.equal(passed(1000, 1000).length, 0);
  assert.equal(nextAbove(4802), null);
  assert.equal(highestReached(0).kind, 'start');
});

test('share text tells a story and links a challenge, never answers', () => {
  const text = resultText(rec(['tour_guide', 'prospie', 'prospie', 'rauner', 'lone_pine']), { baseUrl: 'https://dartillion.example/?date=x', streak: 3 });
  assert.equal(text, [
    'Dartillion #14 · 2,113 ft',
    '▂▁▁▇█',
    'Above Treeline · 1 Lone Pine',
    'Passed: Tour guides stop walking backwards',
    '3-day streak',
    'Beat my climb: https://dartillion.example/?vs=2113&c=14',
  ].join('\n'));
  const quiet = resultText(rec([null, 'prospie'], true), { baseUrl: 'https://d.example/', streak: 1 });
  assert.ok(!quiet.includes('streak') && quiet.includes('relaxed timer') && !quiet.includes('Lone Pine'));
});

test('challenge links are parsed defensively', () => {
  assert.deepEqual(parseChallenge('?vs=2113&c=14'), { ft: 2113, climbNumber: 14 });
  for (const bad of ['', '?vs=abc&c=1', '?vs=9999&c=1', '?vs=-1&c=1', '?vs=10&c=0', '?vs=1.5&c=2', '?vs=<script>&c=1']) {
    assert.equal(parseChallenge(bad), null, bad);
  }
  assert.equal(compareToChallenge(2413, 2113), 'You beat your friend’s 2,113 ft by 300 ft.');
  assert.equal(compareToChallenge(2000, 2113), '113 ft short of your friend’s 2,113 ft.');
  assert.equal(compareToChallenge(500, 500), 'Dead even with your friend at 500 ft.');
});
