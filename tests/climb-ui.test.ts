import assert from 'node:assert/strict';
import test from 'node:test';
import { GAME_CONFIG } from '../src/engine/config';
import { elevationFt, maxPointsFor } from '../src/engine/scoring';
import { TIERS } from '../src/engine/tiers';
import { tierGuides } from '../web/src/screens/stamp';
import { TIER_LINES, missLine, tierLine, timeoutLine } from '../web/src/copy';
import { ZONES, zoneAt } from '../web/src/landmarks';

const MAX = maxPointsFor(5);

test('a perfect day lands exactly on the summit, never above it', () => {
  assert.equal(elevationFt(MAX, MAX), GAME_CONFIG.summitFt);
  assert.equal(elevationFt(MAX + 85, MAX), GAME_CONFIG.summitFt);
  // Four Lone Pines and a Croo: the last step can't overshoot 4,802.
  assert.equal(elevationFt(4 * TIERS.lone_pine.points + TIERS.croo.points, MAX), 4658);
});

test('tier guides near the top merge into one summit line at 4,802 ft', () => {
  const guides = tierGuides(4 * TIERS.lone_pine.points, 5, 'croo');
  assert.ok(guides.every((g) => g.ft <= GAME_CONFIG.summitFt), 'no guide above the summit');
  const summit = guides.filter((g) => g.ft === GAME_CONFIG.summitFt);
  assert.equal(summit.length, 1, 'one summit line, not a stack');
  assert.equal(summit[0]!.label, 'Summit');
  assert.equal(guides.find((g) => g.tier === 'croo')?.hit, true);
});

test('tier guides from the trailhead match the engine and mark the tier you hit', () => {
  const guides = tierGuides(0, 5, 'trippee');
  assert.equal(guides.length, 6);
  assert.deepEqual(guides.map((g) => g.ft), [96, 144, 288, 576, 816, 960]);
  assert.deepEqual(guides.filter((g) => g.hit).map((g) => g.tier), ['trippee']);
});

test('reveal lines are stable for the same answer and come from the right tier', () => {
  assert.equal(tierLine('uga', 'PLACE-0001:kaf'), tierLine('uga', 'PLACE-0001:kaf'));
  assert.ok(TIER_LINES.croo.includes(tierLine('croo', 'X:y')));
  assert.ok(timeoutLine('TRAD-0002').length > 5);
});

test('rival schools get their own miss line; other misses rotate', () => {
  assert.equal(missLine('Harvard Yard'), 'Wrong school, wrong state, wrong vibe.');
  assert.match(missLine('YALE'), /Yale/);
  const a = missLine('banana');
  const b = missLine('banana');
  assert.notEqual(a, b, 'two misses in a row get different lines');
});

test('zones line up with climb ranks and cover the whole mountain', () => {
  assert.equal(ZONES[0]!.fraction, 0);
  assert.deepEqual(ZONES.map((z) => z.name), ['Lodj woods', 'Spruce-fir', 'Krummholz', 'The ridge', 'Summit cone']);
  assert.equal(zoneAt(0), 0);
  assert.equal(zoneAt(0.36), 2);
  assert.equal(zoneAt(1), 4);
});
