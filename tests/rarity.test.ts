import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTier, ladderDistance, resolveTier, rubricScore } from '../src/rarity/rubric';
import { EMPIRICAL, empiricalTier, priorShares, proposeRetier, smoothedShares } from '../src/rarity/empirical';

test('rubric thresholds', () => {
  assert.equal(estimateTier(['everyday', 'campus_famous']).tier, 'prospie'); // 6
  assert.equal(estimateTier(['campus_famous', 'glossary']).tier, 'trippee'); // 3
  assert.equal(estimateTier(['glossary']).tier, 'croo'); // 1
  assert.equal(estimateTier(['glossary', 'niche']).tier, 'rauner'); // 0
  assert.equal(estimateTier(['archival']).tier, 'rauner');
  assert.equal(rubricScore(['everyday', 'dated', 'off_prompt']), 0);
});

test('Tour Guide needs fun_fact and enough commonness', () => {
  assert.equal(estimateTier(['famous_outside', 'fun_fact']).tier, 'tour_guide');
  assert.equal(estimateTier(['glossary', 'fun_fact']).tier, 'croo', 'too obscure to be the obvious clever pick');
  assert.equal(estimateTier(['everyday', 'signature', 'fun_fact']).tier, 'tour_guide');
});

test('explanation spells out the arithmetic', () => {
  assert.equal(estimateTier(['glossary', 'dated']).explanation, 'glossary +1, dated -2 = -1; < 1');
});

test('resolveTier: Lone Pine designation wins, then override, then rubric', () => {
  assert.equal(resolveTier({ signals: ['archival'], isLonePine: true }).final, 'lone_pine');
  assert.equal(resolveTier({ signals: ['glossary'], override: { tier: 'trippee', reason: 'x'.repeat(20) }, isLonePine: false }).final, 'trippee');
  assert.equal(resolveTier({ signals: ['glossary'], isLonePine: false }).final, 'croo');
});

test('ladderDistance treats Tour Guide as the Prospie rung', () => {
  assert.equal(ladderDistance('prospie', 'rauner'), 3);
  assert.equal(ladderDistance('tour_guide', 'trippee'), 1);
  assert.equal(ladderDistance('croo', 'croo'), 0);
});

test('empirical smoothing leans on the prior with little data', () => {
  const prior = priorShares({ a: 'prospie', b: 'rauner' });
  assert.ok(Math.abs(prior.a! + prior.b! - 1) < 1e-9);
  const few = smoothedShares(prior, { b: 3 });
  assert.ok(few.a! > few.b!, 'three answers do not flip a strong prior');
  const many = smoothedShares(prior, { a: 10, b: 990 });
  assert.ok(many.b! > 0.9);
});

test('empiricalTier thresholds', () => {
  assert.equal(empiricalTier(0.2, false), 'prospie');
  assert.equal(empiricalTier(0.05, true), 'tour_guide');
  assert.equal(empiricalTier(0.05, false), 'trippee');
  assert.equal(empiricalTier(0.01, false), 'croo');
  assert.equal(empiricalTier(0.001, false), 'rauner');
});

test('no proposals below the response threshold; Lone Pine never retiered', () => {
  const tiers = { a: 'prospie', b: 'rauner', c: 'lone_pine' } as const;
  assert.deepEqual(proposeRetier({ tiers, funFact: new Set(), counts: { a: 5 } }).proposals, []);
  const n = EMPIRICAL.minResponses;
  const { proposals } = proposeRetier({ tiers, funFact: new Set(), counts: { a: 1, b: n * 7, c: n } });
  assert.ok(proposals.some((p) => p.answerId === 'b' && p.to === 'prospie'));
  assert.ok(proposals.some((p) => p.answerId === 'a'));
  assert.ok(!proposals.some((p) => p.answerId === 'c'));
});
