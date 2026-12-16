import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactKey, normalizeKey, sortedKey } from '../src/answers/normalize';
import { fuzzyLimit, osaDistance } from '../src/answers/distance';
import { buildIndex, findNearNeighbors, matchInput } from '../src/answers/matcher';

test('normalizeKey folds case, accents, apostrophes and punctuation', () => {
  assert.equal(normalizeKey("  'Shmen "), 'shmen');
  assert.equal(normalizeKey('’shmenu'), 'shmenu');
  assert.equal(normalizeKey('Café Déjà-vu'), 'cafe deja vu');
  assert.equal(normalizeKey('D-Plan'), 'd plan');
  assert.equal(normalizeKey('Dr. Seuss'), 'dr seuss');
  assert.equal(normalizeKey('Salt & Pepper'), 'salt and pepper');
  assert.equal(normalizeKey('the Hop'), 'hop');
  assert.equal(normalizeKey('The'), 'the', 'a bare "the" is kept');
  assert.equal(normalizeKey('A-side'), 'a side', '"a" is never stripped');
  assert.equal(normalizeKey('!!!'), '');
});

test('compact and sorted keys', () => {
  assert.equal(compactKey('d plan'), 'dplan');
  assert.equal(sortedKey('ravine lodge moosilauke'), 'lodge moosilauke ravine');
});

test('osaDistance counts adjacent swaps as one edit and respects the bound', () => {
  assert.equal(osaDistance('kitten', 'sitting'), 3);
  assert.equal(osaDistance('drsuess', 'drseuss'), 1);
  assert.equal(osaDistance('abc', 'abc'), 0);
  assert.equal(osaDistance('', 'abc'), 3);
  assert.equal(osaDistance('abcdef', 'uvwxyz', 1), 2, 'returns max + 1 once over the bound');
  assert.equal(osaDistance('short', 'muchlongerword', 2), 3);
});

test('fuzzyLimit by length', () => {
  assert.deepEqual([3, 4, 5, 8, 9, 20].map(fuzzyLimit), [0, 0, 1, 1, 2, 2]);
});

const answers = [
  { id: 'baker', names: ['Baker-Berry Library', 'Baker Library', 'Baker'] },
  { id: 'dplan', names: ['D-Plan'] },
  { id: 'blitz', names: ['blitz'] },
  { id: 'flitz', names: ['flitz'] },
  { id: 'bletz', names: ['bletz'] },
  { id: 'ship', names: ['ship'], exactOnly: true },
  { id: 'hop', names: ['the Hop', 'Hopkins Center'] },
];
const { index } = buildIndex(answers);

test('matching stages: exact, compact, sorted, core, fuzzy', () => {
  assert.deepEqual(matchInput(index, 'BAKER'), { kind: 'match', answerId: 'baker', stage: 'exact', distance: 0 });
  assert.equal((matchInput(index, 'dplan') as { stage: string }).stage, 'compact');
  assert.equal((matchInput(index, 'library baker') as { stage: string }).stage, 'sorted');
  // "Centre" and "Center" are both type words, so this is a core match (the player confirms it).
  const core = matchInput(index, 'Hopkins Centre');
  assert.equal(core.kind, 'match');
  assert.equal((core as { stage: string; answerId: string }).answerId, 'hop');
  assert.equal((core as { stage: string }).stage, 'core');
  const fuzzy = matchInput(index, 'Hopkns Center');
  assert.equal((fuzzy as { answerId: string }).answerId, 'hop');
  assert.ok(['fuzzy', 'core_fuzzy'].includes((fuzzy as { stage: string }).stage));
});

test('leading "the" is optional on both sides', () => {
  assert.equal((matchInput(index, 'hop') as { answerId: string }).answerId, 'hop');
  assert.equal((matchInput(index, 'The Hop') as { answerId: string }).answerId, 'hop');
});

test('short inputs never fuzzy-match', () => {
  assert.deepEqual(matchInput(index, 'shp'), { kind: 'miss' });
  assert.deepEqual(matchInput(index, 'hopp'), { kind: 'miss' });
});

test('equidistant typos are ambiguous, not guessed', () => {
  // "blxtz" is one edit from both blitz and bletz.
  assert.deepEqual(matchInput(index, 'blxtz'), { kind: 'ambiguous', candidates: ['bletz', 'blitz'] });
  // "blits" is closer to blitz.
  assert.equal((matchInput(index, 'blits') as { answerId: string }).answerId, 'blitz');
});

test('exactOnly answers skip typo tolerance', () => {
  const { index: idx } = buildIndex([{ id: 'ship', names: ['ships'], exactOnly: true }]);
  assert.deepEqual(matchInput(idx, 'shipz'), { kind: 'miss' });
  assert.equal(matchInput(idx, 'ships').kind, 'match');
});

test('prompt-level fuzzy off', () => {
  const { index: idx } = buildIndex([{ id: 'smile', names: ['smile'] }], { fuzzy: false });
  assert.deepEqual(matchInput(idx, 'smilee'), { kind: 'miss' });
  assert.equal(idx.fuzzyKeys.length, 0);
});

test('empty input', () => {
  assert.deepEqual(matchInput(index, '   '), { kind: 'empty' });
  assert.deepEqual(matchInput(index, '?!'), { kind: 'empty' });
});

test('collisions and near neighbors are reported', () => {
  const { collisions } = buildIndex([
    { id: 'a', names: ['Foco'] },
    { id: 'b', names: ['FoCo!'] },
  ]);
  assert.equal(collisions.length >= 1, true);
  assert.deepEqual(collisions[0]!.answerIds.sort(), ['a', 'b']);
  const near = findNearNeighbors(index);
  assert.ok(near.some((n) => [n.a, n.b].sort().join() === 'bletz,blitz'));
  assert.ok(!near.some((n) => [n.a, n.b].sort().join() === 'blitz,flitz'), 'different first letters are not neighbors');
});

test('the index survives a JSON round trip', () => {
  const revived = JSON.parse(JSON.stringify(index));
  assert.equal((matchInput(revived, 'Baker Library') as { answerId: string }).answerId, 'baker');
  assert.deepEqual(matchInput(revived, 'constructor'), { kind: 'miss' }, 'no prototype keys leak into lookups');
});

test('typo tolerance never changes the first letter', () => {
  const { index: idx } = buildIndex([{ id: 'lebanon', names: ['Lebanon', 'Lebanon NH'] }]);
  assert.deepEqual(matchInput(idx, 'w lebanon nh'), { kind: 'miss' }, 'West Lebanon is not Lebanon');
  assert.equal((matchInput(idx, 'lebanonn') as { answerId: string }).answerId, 'lebanon');
});
