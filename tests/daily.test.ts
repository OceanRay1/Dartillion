import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { lintContent } from '../src/content/lint';
import { addDays } from '../src/schedule/dateKey';
import { loadContent } from '../src/content/load';
import { fakeLlm, type LlmRequest } from '../server/ai/llm';
import { memoryStore } from '../server/ai/store';
import { parseJudgment } from '../server/ai/judge';
import { generatePrompts, mergeLearned, reliabilityFor, runDaily, topUpSchedule, type DailyOptions } from '../scripts/daily/lib';

function tempContent(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'dartillion-')), 'content');
  cpSync(resolve(import.meta.dirname, '..', 'content'), dir, { recursive: true });
  return dir;
}

/** A scripted researcher: verification and prompt drafting, keyed off the system prompt. */
function researcher(opts: { refute?: string[]; tinyFamily?: string } = {}) {
  let drafts = 0;
  return fakeLlm((req: LlmRequest) => {
    const user = JSON.parse(req.user) as Record<string, unknown>;
    if (req.system.includes('fact-check')) {
      const answer = String(user.answer);
      if (opts.refute?.includes(answer)) return JSON.stringify({ confirmed: false, source: null, note: 'No support found.' });
      return JSON.stringify({ confirmed: true, source: { url: `https://home.dartmouth.edu/verify/${encodeURIComponent(answer)}`, title: `About ${answer}`, publisher: 'Dartmouth' }, note: 'Listed on a Dartmouth page.' });
    }
    const family = String(user.family);
    drafts += 1;
    const n = family === opts.tinyFamily ? 8 : 36;
    const sig = (i: number) => (i < 3 ? ['everyday', 'campus_famous'] : i < 8 ? ['campus_famous', 'glossary'] : i < 20 ? ['glossary'] : ['archival']);
    return 'Here you go:\n' + JSON.stringify({
      text: `Name a ${family} thing, draft ${drafts}`,
      scope: 'Anything that fits.',
      answers: Array.from({ length: n }, (_, i) => ({
        canonical: `${family} item ${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)} ${drafts}`,
        aliases: [],
        signals: sig(i),
        source: { url: `https://home.dartmouth.edu/${family}/${drafts}/${i}`, title: `${family} ${i}`, publisher: 'Dartmouth' },
      })),
      lonePine: `${family} item z0 ${drafts}`,
      fact: { text: `A sourced fact about the ${family} prompt.`, source: { url: `https://home.dartmouth.edu/${family}/${drafts}/fact`, title: 'Fact', publisher: 'Dartmouth' } },
    });
  });
}

function options(dir: string, extra: Partial<DailyOptions> = {}): DailyOptions {
  return {
    contentDir: dir, today: '2027-01-08', llm: researcher(), store: memoryStore(), model: 'test',
    serve: ['verified', 'sourced'], aheadDays: 1, maxVerify: 20, maxGenerate: 6, timeoutMs: 1000, log: () => undefined,
    ...extra,
  };
}

const errorsIn = (dir: string) => {
  const { content, issues } = loadContent(dir);
  return [...issues, ...lintContent(content, { production: true, minStatus: 'sourced' })].filter((i) => i.level === 'error');
};

test('source reliability comes from the domain', () => {
  assert.equal(reliabilityFor('https://home.dartmouth.edu/x'), 'primary');
  assert.equal(reliabilityFor('https://www.thedartmouth.com/article/1'), 'student_press');
  assert.equal(reliabilityFor('https://en.wikipedia.org/wiki/X'), 'tertiary');
  assert.equal(reliabilityFor('https://www.nh.gov/x'), 'primary');
  assert.equal(reliabilityFor('https://example.com/x'), 'secondary');
});

test('learned answers: confirmed ones join the bank with their source; refuted ones are revoked', async () => {
  const dir = tempContent();
  const store = memoryStore();
  const now = new Date('2027-01-08T20:00:00Z');
  const j = (input: string, canonical: string) => parseJudgment(JSON.stringify({ valid: true, canonical, confidence: 0.95, signals: ['regional', 'niche'] }), input, 'm', now);
  await store.putIfAbsent('UV-0001', 'hartfordvillage', j('hartford village', 'Hartford Village'));
  await store.putIfAbsent('UV-0001', 'hartfordvillagevt', j('Hartford Village VT', 'Hartford Village'));
  await store.putIfAbsent('UV-0001', 'atlantis', j('atlantis', 'Atlantis'));
  const o = options(dir, { store, llm: researcher({ refute: ['Atlantis'] }) });
  const r = await mergeLearned(o);
  assert.deepEqual(r, { merged: 1, revoked: 1 });

  const { content } = loadContent(dir);
  const uv = content.prompts.find((p) => p.prompt.id === 'UV-0001')!.prompt;
  const added = uv.answers.find((a) => a.canonical === 'Hartford Village')!;
  assert.deepEqual(added.aliases, ['Hartford Village VT'], 'other spellings players used become aliases');
  assert.equal(added.verification, 'needs_check');
  assert.equal(content.sources[added.sources[0]!]!.url, 'https://home.dartmouth.edu/verify/Hartford%20Village');
  assert.deepEqual(errorsIn(dir).filter((e) => e.promptId === 'UV-0001'), []);

  const statuses = (await store.all()).map((s) => `${s.key}:${s.judgment.status}`).sort();
  assert.deepEqual(statuses, ['atlantis:revoked', 'hartfordvillage:merged', 'hartfordvillagevt:merged']);
  assert.deepEqual(await mergeLearned(o), { merged: 0, revoked: 0 }, 'nothing is checked twice');
});

test('new prompts are kept only if they pass every content rule', async () => {
  const dir = tempContent();
  const outsBefore = readdirSync(join(dir, 'prompts')).filter((f) => f.startsWith('OUT-')).length;
  const made = await generatePrompts(options(dir, { llm: researcher({ tinyFamily: 'out' }) }), ['place', 'out']);
  assert.equal(made.length, 1, 'the 8-answer draft fails the pool gate and is dropped');
  const placeId = made[0]!;
  assert.match(placeId, /^PLACE-\d{4}$/);
  const { content } = loadContent(dir);
  const p = content.prompts.find((x) => x.prompt.id === placeId)!.prompt;
  assert.equal(p.status, 'sourced');
  assert.equal(p.answers.length, 36);
  assert.ok(p.answers.find((a) => a.id === p.lonePine)?.fact);
  assert.deepEqual(errorsIn(dir).filter((e) => e.promptId === placeId), []);
  assert.equal(readdirSync(join(dir, 'prompts')).filter((f) => f.startsWith('OUT-')).length, outsBefore, 'no file for the rejected draft');
});

/** The first day after everything already on the schedule (the dates move when the schedule does). */
function firstOpenDay(dir: string): string {
  const dates = loadContent(dir).content.schedule.days.map((d) => d.date).sort();
  return addDays(dates[dates.length - 1]!, 1);
}

test('the autopilot schedules ahead from the existing pool, and researches when the pool runs out', async () => {
  const dir = tempContent();
  const open = firstOpenDay(dir);
  // The current content fills the scheduled days and beyond without research.
  const top = topUpSchedule(options(dir, { llm: null, today: open, aheadDays: 2 }));
  // The first open day fills from the sourced prompts; the next can't reuse them under the 2-day rule.
  assert.deepEqual(top, { added: [open], stuckOn: addDays(open, 1) });
  const { content } = loadContent(dir);
  assert.deepEqual(lintContent(content).filter((i) => i.level === 'error'), [], 'what it scheduled passes the content lint');
  const schedule = readFileSync(join(dir, 'schedule.yaml'), 'utf8');
  assert.match(schedule, new RegExp(`- date: ${open}\\n    prompts: \\[`));
});

test('without an API key the autopilot only schedules from what exists', async () => {
  const dir = tempContent();
  const open = firstOpenDay(dir);
  const r = await runDaily(options(dir, { llm: null, today: open }));
  assert.deepEqual(r.created, [], 'no research without a key');
  assert.deepEqual(r.scheduled, [open]);
});
