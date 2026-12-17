import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compileContent } from '../src/content/compile';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { fitsLetters } from '../src/content/letters';
import { PromptSchema, type ContentBundle, type Prompt } from '../src/content/schema';
import { checkAnswer } from '../src/validate/check';
import { buildReveal } from '../src/validate/reveal';
import { isOnTime } from '../src/validate/timing';
import type { PromptResult } from '../src/engine/types';

const CONTENT = resolve(import.meta.dirname, '..', 'content');

// ---- The real content directory -------------------------------------------

const { content, issues: loadIssues } = loadContent(CONTENT);

test('real content loads and lints with no errors', () => {
  const errors = [...loadIssues, ...lintContent(content)].filter((i) => i.level === 'error');
  assert.deepEqual(errors, []);
  assert.ok(content.prompts.length >= 5);
});

test('production lint refuses to schedule unverified prompts', () => {
  const errors = lintContent(content, { production: true }).filter((i) => i.level === 'error');
  assert.ok(errors.every((e) => e.code === 'day-unverified'));
});

const { catalog, bank } = compileContent(content);

test('public catalog carries prompt text and nothing about answers', () => {
  const text = JSON.stringify(catalog);
  for (const leak of ['blitzmail', 'aliases', 'signals', 'tier', 'lonePine', 'index']) {
    assert.ok(!text.includes(leak), `catalog leaks "${leak}"`);
  }
  assert.equal(catalog.prompts['LIFE-0001']!.text, 'Name a piece of Dartmouth slang');
});

test('server bank carries no rationale, notes, source IDs or counts', () => {
  const text = JSON.stringify(bank);
  for (const leak of ['"signals"', '"note"', '"verification"', 'd-2016-vocab', '"count":', '"counts":']) {
    assert.ok(!text.includes(leak), `bank leaks ${leak}`);
  }
});

test('every canonical name and alias matches its own answer', () => {
  for (const { prompt } of content.prompts) {
    const compiled = bank.prompts[prompt.id]!;
    for (const a of prompt.answers) {
      for (const name of [a.canonical, ...a.aliases]) {
        const r = checkAnswer(compiled, name);
        assert.equal(r.kind, 'accepted', `${prompt.id}: "${name}" → ${r.kind}`);
        if (r.kind === 'accepted') assert.equal(r.answerId, a.id, `${prompt.id}: "${name}"`);
      }
    }
  }
});

test('checkAnswer on real prompts', () => {
  const life = bank.prompts['LIFE-0001']!;
  const food = checkAnswer(life, 'Food Court');
  assert.equal(food.kind === 'accepted' && food.canonical, 'FoCo');
  assert.deepEqual(checkAnswer(life, 'NARP'), { kind: 'miss', rejected: true }, 'a notAnswer is rejected outright (never judged)');
  assert.deepEqual(checkAnswer(life, ''), { kind: 'invalid', reason: 'empty' });
  assert.deepEqual(checkAnswer(life, 'x'.repeat(61)), { kind: 'invalid', reason: 'too_long' });
  const lone = checkAnswer(life, '’shmenu');
  assert.equal(lone.kind === 'accepted' && lone.tier, 'lone_pine');
  assert.equal(lone.kind === 'accepted' && lone.points, 100);
  const uv = bank.prompts['UV-0001']!;
  assert.equal(checkAnswer(uv, 'Hanover').kind, 'miss');
  const typo = checkAnswer(uv, 'Pompanoosic');
  assert.equal(typo.kind === 'accepted' && typo.corrected, true);
  const word = bank.prompts['WORD-0001']!;
  assert.deepEqual(checkAnswer(word, 'smilee'), { kind: 'miss' }, 'wordplay has no typo tolerance');
});

test('reveal never repeats your answer and stops at three rarer examples', () => {
  const life = bank.prompts['LIFE-0001']!;
  const asProspie: PromptResult = {
    promptId: 'LIFE-0001',
    outcome: { kind: 'accepted', answerId: 'blitz', canonical: 'blitz', tier: 'prospie', points: 10 },
    misses: 0, ambiguous: 0, msToAnswer: 4000,
  };
  const r = buildReveal(life, asProspie);
  assert.ok(r.rarer.length <= 3 && r.rarer.length > 0);
  assert.ok(!r.rarer.some((x) => x.canonical === 'blitz'));
  assert.ok(!r.rarer.some((x) => x.tier === 'tour_guide' || x.tier === 'lone_pine'));
  assert.equal(r.lonePine.canonical, "'shmenu");
  assert.equal(r.lonePine.foundIt, false);
  assert.ok(r.lonePine.sources.length > 0);

  const timeout = buildReveal(life, { ...asProspie, outcome: { kind: 'timeout' } });
  assert.equal(timeout.yours, null);
  assert.equal(timeout.message, 'The trail’s still there tomorrow.');
});

test('non-featurable answers never appear in reveal samples', () => {
  const samples = Object.values(bank.prompts['LIFE-0001']!.reveal.samples).flat();
  for (const banned of ['golden-treed', 'silver-treed', 'ship', 'a-side-b-side']) {
    assert.ok(!samples.some((s) => s.answerId === banned), banned);
  }
});

test('server timing window', () => {
  assert.equal(isOnTime({ startedAt: 0, submittedAt: 26_999 }), true);
  assert.equal(isOnTime({ startedAt: 0, submittedAt: 27_001 }), false);
  assert.equal(isOnTime({ startedAt: 0, submittedAt: 41_000, relaxed: true }), true);
  assert.equal(isOnTime({ startedAt: 100, submittedAt: 50 }), false);
});

// ---- Lint rules against small in-memory fixtures ----------------------------

const SOURCES: ContentBundle['sources'] = {
  good: { title: 'Good source', publisher: 'The Dartmouth', url: 'https://example.com/a', accessed: '2026-12-14', reliability: 'student_press' },
  wiki: { title: 'Wiki', publisher: 'Wikipedia', url: 'https://example.com/b', accessed: '2026-12-14', reliability: 'tertiary' },
};

function fixture(overrides: Partial<Prompt> & { answers?: Prompt['answers'] }): ContentBundle {
  const base = PromptSchema.parse({
    id: 'LIFE-0099',
    text: 'Name a test thing',
    family: 'life',
    shape: 'recall',
    slots: [1],
    status: 'draft',
    lonePine: 'deep',
    answers: [
      { id: 'obvious', canonical: 'obvious', sources: ['good'], signals: ['everyday', 'campus_famous'] },
      { id: 'deep', canonical: 'deep cut', sources: ['good'], signals: ['archival'], fact: { text: 'A sourced fact goes here.', sources: ['good'] } },
    ],
  });
  return {
    sources: SOURCES,
    prompts: [{ file: 'content/prompts/LIFE-0099.yaml', prompt: { ...base, ...overrides } }],
    schedule: { launch: '2027-01-08', days: [] },
  };
}

const codes = (bundle: ContentBundle, level: 'error' | 'warn' = 'error') =>
  lintContent(bundle).filter((i) => i.level === level).map((i) => i.code);

const answer = (a: Partial<Prompt['answers'][number]> & { id: string }): Prompt['answers'][number] =>
  ({ canonical: a.id, aliases: [], sources: ['good'], signals: ['glossary'], verification: 'verified', featurable: true, exactOnly: false, ...a });

test('fixture baseline has no errors', () => {
  assert.deepEqual(codes(fixture({})), []);
});

test('lint: alias collision across answers', () => {
  const b = fixture({});
  b.prompts[0]!.prompt.answers.push(answer({ id: 'dupe', canonical: 'Obvious!' }));
  assert.ok(codes(b).includes('alias-collision'));
});

test('lint: verified answer backed only by a wiki', () => {
  const b = fixture({});
  b.prompts[0]!.prompt.answers.push(answer({ id: 'weak', sources: ['wiki'] }));
  assert.ok(codes(b).includes('weak-source'));
});

test('lint: unknown source', () => {
  const b = fixture({});
  b.prompts[0]!.prompt.answers.push(answer({ id: 'ghost', sources: ['nope'] }));
  assert.ok(codes(b).includes('unknown-source'));
});

test('lint: overrides move one rung, never into Tour Guide', () => {
  const twoSteps = fixture({});
  twoSteps.prompts[0]!.prompt.answers.push(answer({ id: 'jump', signals: ['archival'], override: { tier: 'trippee', reason: 'Because I said so, at length.' } }));
  assert.ok(codes(twoSteps).includes('override-distance'));
  const tg = fixture({});
  tg.prompts[0]!.prompt.answers.push(answer({ id: 'tg', signals: ['glossary'], override: { tier: 'tour_guide', reason: 'Everyone says this one, honestly.' } }));
  assert.ok(codes(tg).includes('override-tour-guide'));
});

test('lint: Lone Pine must exist, and must be deep when sourced', () => {
  assert.ok(codes(fixture({ lonePine: 'missing' })).includes('lone-pine-missing'));
  const shallow = fixture({ lonePine: 'obvious', status: 'sourced' });
  assert.ok(codes(shallow).includes('lone-pine-tier'));
  assert.ok(codes(shallow).includes('lone-pine-fact'));
});

test('lint: pool size is a warning for drafts and an error once sourced', () => {
  assert.ok(codes(fixture({}), 'warn').includes('pool-size'));
  assert.ok(codes(fixture({ status: 'sourced' })).includes('pool-size'));
});

test('lint: notAnswers must miss and typoTests must match', () => {
  assert.ok(codes(fixture({ notAnswers: ['obvius'] })).includes('not-answer-matched'));
  assert.ok(codes(fixture({ typoTests: { 'deep kut': 'obvious' } })).includes('typo-test-failed'));
  assert.deepEqual(codes(fixture({ typoTests: { 'deep cutt': 'deep' } })), []);
});

test('lint: wordplay letter checker', () => {
  const b = fixture({ letters: 'moosilauke', minLength: 4, fuzzy: false });
  b.prompts[0]!.prompt.answers = [
    answer({ id: 'moose', signals: ['everyday', 'signature'] }),
    answer({ id: 'koala', signals: ['glossary'] }),
    answer({ id: 'oak', signals: ['glossary'] }),
    answer({ id: 'muesli', signals: ['archival'], fact: { text: 'A sourced fact goes here.', sources: ['good'] } }),
  ];
  b.prompts[0]!.prompt.lonePine = 'muesli';
  const c = codes(b);
  assert.ok(c.includes('letters'), 'koala needs two As');
  assert.ok(c.includes('min-length'), 'oak is three letters');
  assert.ok(fitsLetters('moose', 'moosilauke'));
  assert.ok(!fitsLetters('mousse', 'moosilauke'));
});

test('lint: verified prompts need a reviewer and only verified answers', () => {
  const b = fixture({ status: 'verified' });
  b.prompts[0]!.prompt.answers.push(answer({ id: 'unsure', verification: 'needs_check' }));
  const c = codes(b);
  assert.ok(c.includes('no-reviewer'));
  assert.ok(c.includes('unverified'));
});

test('lint: schedule reruns inside the cooldown', () => {
  const b = fixture({});
  b.schedule.days = [
    { date: '2027-01-08', prompts: ['LIFE-0099'] },
    { date: '2027-01-09', prompts: ['LIFE-0099'] }, // inside the cooldown (GAME_CONFIG.rerunCooldownDays)
  ];
  assert.ok(codes(b).includes('rerun-too-soon'));
});
