import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { mergeAliasGroups } from '../scripts/harvest/alias-registry';
import { nextPromptId, promptYaml } from '../scripts/harvest/prompt-file';
import { formatReport, importBatch, mergeSeeds, prepareItem, rewriteHead, InboxItemSchema } from '../scripts/import-lib';
import { filterPrompts, playedState, scheduleNote, scheduledDates } from '../scripts/list-filter';
import { compileContent } from '../src/content/compile';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { AnswerSchema } from '../src/content/schema';
import { checkAnswer } from '../src/validate/check';

const never = (async () => { throw new Error('no network in tests'); }) as unknown as typeof fetch;
const tmp = () => mkdtempSync(join(tmpdir(), 'import-'));
function tempContent(): string {
  const dir = join(tmp(), 'content');
  cpSync(resolve('content'), dir, { recursive: true });
  return dir;
}

const REGISTRY = `# header comment
- names: ["Hopkins Center for the Arts", "The Hop"]
- names: ["Class of 1953 Commons", "FoCo", "53 Commons"]
  note: "kept as is"
- names: ["Block Style"]
`;

test('alias merge: appends new groups, extends matching ones in place, never duplicates', () => {
  const a = mergeAliasGroups(REGISTRY, [
    { names: ['FoCo', 'Food Court'] }, // extends the Commons group
    { names: ['Dartmouth Aires', 'The Aires'], families: ['life'] },
    { names: ['Hopkins Center', 'hopkins center for the arts'] }, // matches by normalized name
    { names: ['The Hop', 'FoCo'] }, // would join two existing groups: refused
  ], '2027-01-01');
  assert.equal(a.groupsCreated, 1);
  assert.equal(a.groupsExtended, 2);
  assert.equal(a.namesAdded, 1 + 2 + 1, 'Food Court; the Aires pair; Hopkins Center');
  assert.match(a.text, /^# header comment$/m, 'comments survive');
  assert.match(a.text, /- names: \["Class of 1953 Commons", "FoCo", "53 Commons", "Food Court"\]\n  note: "kept as is"/, 'extended on the same line, note intact');
  assert.match(a.text, /- names: \["Hopkins Center for the Arts", "The Hop", "Hopkins Center"\]/);
  assert.ok(a.skipped.some((s) => /2 different groups/.test(s)), 'a bridge between two groups is refused, not attached to one');
  assert.doesNotMatch(a.text, /"The Hop", "FoCo"/);
  assert.match(a.text, /# Imported on 2027-01-01\n- names: \["Dartmouth Aires", "The Aires"\]\n  families: \["life"\]/);
  const parsed = parse(a.text) as Array<{ names: string[] }>;
  assert.equal(parsed.length, 4);

  const again = mergeAliasGroups(a.text, [{ names: ['FoCo', 'Food Court'] }, { names: ['Dartmouth Aires', 'The Aires'] }]);
  assert.equal(again.namesAdded, 0, 'a second import adds nothing');
  assert.equal(again.text, a.text);
});

test('alias merge: needs two names, merges overlaps inside one batch, explains what it cannot edit', () => {
  const r = mergeAliasGroups(REGISTRY, [
    { names: ['Lonely'] },
    { names: ['Tuck', 'Tuck School', 'tuck school'] },
    { names: ['Tuck School', 'Tuck School of Business'] }, // overlaps the group created a moment ago
  ]);
  assert.ok(r.skipped.some((s) => /at least two different names/.test(s)));
  const tuck = (parse(r.text) as Array<{ names: string[] }>).find((g) => g.names.includes('Tuck'))!;
  assert.deepEqual(tuck.names, ['Tuck', 'Tuck School', 'Tuck School of Business']);
  assert.equal(r.groupsCreated, 1);

  // A group written over several lines isn't edited blindly: the new name is reported instead.
  const block = mergeAliasGroups('- names:\n    - "Alpha"\n    - "Beta"\n', [{ names: ['Alpha', 'Gamma'] }]);
  assert.equal(block.namesAdded, 0);
  assert.ok(block.skipped.some((s) => /add it by hand/.test(s)));
});

test('inbox items: seeds de-duplicated, conflicting not-answers dropped, Lone Pine matched by name or nickname', () => {
  const item = InboxItemSchema.parse({
    text: 'Name a Dartmouth a cappella group', family: 'life',
    seed: ['Dartmouth Aires | Aires', 'Dartmouth Cords', 'dartmouth aires', 'Dartmouth Subtleties | Subtleties'],
    notAnswers: ['group', 'Aires', 'group'],
    lonePineCandidate: 'Subtleties',
  });
  const p = prepareItem(item);
  assert.deepEqual(p.seed, ['Dartmouth Aires | Aires', 'Dartmouth Cords', 'Dartmouth Subtleties | Subtleties']);
  assert.deepEqual(p.notAnswers, ['group']);
  assert.equal(p.lonePine, 'dartmouth-subtleties');
  assert.ok(p.notes.some((n) => /listed twice/.test(n)) && p.notes.some((n) => /also a seed answer/.test(n)));
  assert.equal(prepareItem({ ...item, lonePineCandidate: 'Nobody' }).lonePine, 'auto');
  // A not-answer that partly matches a seed: dropped when it's a word from the question, kept (and flagged by lint) otherwise.
  const orch = prepareItem(InboxItemSchema.parse({ text: 'Name a Dartmouth student orchestra', family: 'life', seed: ['Dartmouth Symphony Orchestra'], notAnswers: ['orchestra', 'symphony'] }));
  assert.deepEqual(orch.notAnswers, ['symphony'], '"orchestra" is in the question: rejected automatically anyway');
  assert.ok(orch.notes.some((n) => /"orchestra" dropped/.test(n)) && orch.notes.some((n) => /"symphony" would match/.test(n)));
  assert.equal(InboxItemSchema.safeParse({ text: 'Name something', family: 'nope' }).success, false);
  assert.equal(InboxItemSchema.safeParse({ text: 'Name something cool', family: 'life', extra: 1 }).success, false, 'unknown keys are mistakes');
});

test('IDs: one past the highest, counting what this batch already took, and skipping idea IDs', () => {
  const dir = tmp();
  mkdirSync(join(dir, 'prompts'));
  mkdirSync(join(dir, 'ideas'));
  writeFileSync(join(dir, 'prompts', 'LIFE-0002.yaml'), '');
  writeFileSync(join(dir, 'ideas', 'LIFE-0003.yaml'), '');
  assert.equal(nextPromptId(dir, 'life'), 'LIFE-0004', 'LIFE-0003 is an idea');
  assert.equal(nextPromptId(dir, 'life', new Set(['LIFE-0004'])), 'LIFE-0005');
  assert.equal(nextPromptId(dir, 'out'), 'OUT-0001');
  assert.ok(!/curated/.test(promptYaml({ id: 'LIFE-0004', text: 'Name a thing', family: 'life' })), 'the plain scaffold has no curated line');
  assert.match(promptYaml({ id: 'LIFE-0004', text: 'Name a thing', family: 'life', curated: true, seed: ['A | a'] }), /curated: true[\s\S]*seed:\n {2}- "A \| a"/);
});

const INBOX = `
- text: "Name a Dartmouth a cappella group"
  family: life
  seed: ["Dartmouth Aires | Aires", "Dartmouth Cords | Cords", "Dartmouth Subtleties"]
  notAnswers: ["group", "choir"]
  aliases: ["Dartmouth Aires | The Aires", ["Dartmouth Cords", "Cords of Dartmouth"]]
  lonePineCandidate: "Dartmouth Subtleties"
- text: "Name a Dartmouth student orchestra"
  family: life
  seed: ["Dartmouth Symphony Orchestra | DSO", "Handel Society"]
  notAnswers: ["orchestra", "band"]
  lonePineFact: "The Dartmouth Symphony Orchestra performs at the Hopkins Center."
  lonePineCandidate: "DSO"
- text: "Name a Dartmouth acronym or abbreviation"
  family: life
  seed: ["DOC"]
- text: "Name something with no seed"
  family: life
- text: "Name a thing in a made-up family"
  family: nowhere
  seed: ["x"]
`;

test('import: dry run writes nothing; the real run creates, merges, populates and lints; a rerun adds nothing', async () => {
  const dir = tempContent();
  const inboxFile = join(dir, 'inbox.yaml');
  writeFileSync(inboxFile, INBOX);
  const promptsBefore = readdirSync(join(dir, 'prompts')).length;
  const aliasesBefore = readFileSync(join(dir, 'aliases.yaml'), 'utf8');

  const dry = await importBatch({ contentDir: dir, inboxFile, dry: true, offline: true, fetchImpl: never });
  assert.equal(readdirSync(join(dir, 'prompts')).length, promptsBefore, 'a dry run creates no files');
  assert.equal(readFileSync(join(dir, 'aliases.yaml'), 'utf8'), aliasesBefore, 'and no nickname changes');
  assert.deepEqual(dry.prompts.map((p) => [p.id, p.answers]), [['LIFE-0013', 3], ['LIFE-0014', 2]]);
  assert.equal(dry.aliases.namesAdded, 4, 'what it would merge');
  assert.ok(dry.skipped.some((s) => /already LIFE-0003/.test(s)), 'text already in the game');
  assert.equal(dry.invalid.length, 2, 'no seed; unknown family');
  assert.match(formatReport(dry), /DRY RUN[\s\S]*Run again without --dry/);

  const r = await importBatch({ contentDir: dir, inboxFile, offline: true, fetchImpl: never });
  assert.deepEqual(r.prompts.map((p) => p.id), ['LIFE-0013', 'LIFE-0014']);
  for (const p of r.prompts) assert.deepEqual(p.errors, [], `${p.id} lints clean`);
  assert.ok(!r.prompts.some((p) => p.warnings.some((w) => w.code === 'seed-unbacked')), 'curated: no seed-unbacked warning');

  const file = readFileSync(join(dir, 'prompts', 'LIFE-0013.yaml'), 'utf8');
  assert.match(file, /^curated: true$/m);
  assert.match(file, /^lonePine: dartmouth-subtleties$/m);
  assert.match(file, /^notAnswers: \["group", "choir"\]$/m);
  assert.match(file, /Harvested by `npm run content:populate`/);
  assert.match(readFileSync(join(dir, 'prompts', 'LIFE-0014.yaml'), 'utf8'), /^lonePineFact: "The Dartmouth Symphony Orchestra performs/m);
  assert.equal(r.prompts[1]!.lonePineFactFrom, 'hand');
  assert.equal(r.prompts[1]!.lonePine, 'dartmouth-symphony-orchestra');

  const aliases = parse(readFileSync(join(dir, 'aliases.yaml'), 'utf8')) as Array<{ names: string[]; families?: string[] }>;
  const aires = aliases.find((g) => g.names.includes('Dartmouth Aires'))!;
  assert.deepEqual(aires.families, ['life'], 'limited to the prompt’s family');
  assert.equal(r.aliases.namesAdded, 4);
  assert.match(readFileSync(join(dir, 'aliases.yaml'), 'utf8'), /^# Keep generic words/m, 'the registry’s own comments survive');

  // The game accepts the imported answer and its registry nickname, and still rejects the not-answers.
  const { bank } = compileContent(loadContent(dir).content);
  const prompt = bank.prompts['LIFE-0013']!;
  assert.equal(checkAnswer(prompt, 'Dartmouth Aires').kind, 'accepted');
  assert.equal(checkAnswer(prompt, 'Cords of Dartmouth').kind, 'accepted', 'nickname from the registry');
  assert.equal(checkAnswer(prompt, 'choir').kind, 'miss');
  assert.equal(checkAnswer(prompt, 'a cappella').kind, 'miss', 'a word from the question is rejected automatically');

  const again = await importBatch({ contentDir: dir, inboxFile, offline: true, fetchImpl: never });
  assert.equal(again.prompts.length, 0, 'prompts already in the game are skipped');
  assert.equal(again.aliases.namesAdded, 0);
  assert.equal(readdirSync(join(dir, 'prompts')).length, promptsBefore + 2);
  assert.ok(existsSync(join(dir, 'prompts', 'LIFE-0013.yaml')));
});

test('import: an inbox pasted with its ```yaml fence still reads', async () => {
  const dir = tempContent();
  writeFileSync(join(dir, 'inbox.yaml'), '```yaml\n- text: "Name a Dartmouth fence test item"\n  family: life\n  seed: ["Alpha Thing", "Beta Thing"]\n```\n');
  const r = await importBatch({ contentDir: dir, inboxFile: join(dir, 'inbox.yaml'), dry: true, offline: true, fetchImpl: never });
  assert.equal(r.prompts.length, 1);
  assert.deepEqual(r.invalid, []);
});

test('import: a missing or non-list inbox is a clear error', async () => {
  const dir = tempContent();
  await assert.rejects(importBatch({ contentDir: dir, inboxFile: join(dir, 'nope.yaml'), offline: true }), /No inbox file/);
  writeFileSync(join(dir, 'bad.yaml'), 'text: not a list\n');
  await assert.rejects(importBatch({ contentDir: dir, inboxFile: join(dir, 'bad.yaml'), offline: true }), /must be a YAML list/);
});

test('lint: curated or source-less seed lists get no seed-unbacked warning, but every other check still runs', () => {
  const { content } = loadContent(resolve('content'));
  const base = content.prompts.find((p) => p.prompt.id === 'PLACE-0002')!;
  const a = (id: string, canonical: string, aliases: string[] = []) => AnswerSchema.parse({ id, canonical, aliases, signals: ['niche'], sources: ['dartillion-starter'], verification: 'needs_check' });
  const answers = [a('mass-row', 'Mass Row'), a('topliff', 'Topliff'), a('topliff-dupe', 'Topliff Hall', ['Topliff'])];
  const lint = (patch: Partial<typeof base.prompt>) =>
    lintContent({ ...content, prompts: [{ ...base, prompt: { ...base.prompt, answers, ...patch } }] }).filter((i) => i.promptId === 'PLACE-0002');
  const codes = (patch: Partial<typeof base.prompt>) => lint(patch).map((i) => i.code);

  assert.ok(codes({}).includes('seed-unbacked'), 'sources listed, nothing backs the seeds: still reported');
  assert.ok(!codes({ curated: true }).includes('seed-unbacked'), 'curated: true');
  assert.ok(!codes({ harvest: [] }).includes('seed-unbacked'), 'no harvest sources at all');
  assert.ok(codes({ curated: false }).includes('seed-unbacked'), 'curated: false changes nothing');

  // Curated prompts keep every other check: duplicates, not-answers, traps from the question.
  const strict = lint({ curated: true, notAnswers: ['Mass Row'] });
  assert.ok(strict.some((i) => i.code === 'not-answer-matched' && i.level === 'error'));
  assert.ok(strict.some((i) => i.code === 'alias-collision' && i.level === 'error'), 'two answers sharing "Topliff"');
  const dupe = lint({ curated: true, answers: [a('mass-row', 'Mass Row'), a('mass-row', 'Mass Row Again')] });
  assert.ok(dupe.some((i) => i.code === 'duplicate-answer'));
});

test('content:list hides played prompts by default; --all, --upcoming and --drafts narrow or widen it', () => {
  const schedule = { launch: '2027-01-06', days: [
    { date: '2027-01-06', prompts: ['A', 'B'] }, { date: '2027-01-07', prompts: ['C', 'A2'] }, { date: '2027-01-10', prompts: ['C', 'D'] },
  ] };
  const entries = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, status: id === 'E' || id === 'D' ? 'draft' : 'sourced' }));
  const ids = (flags: Parameters<typeof filterPrompts>[3], today = '2027-01-08') => filterPrompts(entries, schedule, today, flags).shown.map((e) => e.id);

  assert.deepEqual(scheduledDates(schedule).get('C'), ['2027-01-07', '2027-01-10']);
  assert.equal(playedState(['2027-01-06'], '2027-01-08'), 'past');
  assert.equal(playedState(['2027-01-07', '2027-01-10'], '2027-01-08'), 'upcoming', 'scheduled again later');
  assert.equal(playedState(undefined, '2027-01-08'), 'unscheduled');
  assert.deepEqual(ids({}), ['C', 'D', 'E'], 'A and B were played');
  assert.deepEqual(ids({ all: true }), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(ids({ upcoming: true }), ['C', 'D'], 'unscheduled E is not upcoming');
  assert.deepEqual(ids({ drafts: true }), ['D', 'E']);
  assert.deepEqual(ids({ drafts: true, all: true }), ['D', 'E']);
  assert.deepEqual(ids({}, '2027-01-05'), ['A', 'B', 'C', 'D', 'E'], 'before launch nothing is played');
  assert.equal(filterPrompts(entries, schedule, '2027-01-08', {}).hiddenPlayed, 2);
  assert.equal(filterPrompts(entries, schedule, '2027-01-08', { all: true }).hiddenPlayed, 0);
  assert.equal(scheduleNote(['2027-01-06'], '2027-01-08'), 'played 2027-01-06');
  assert.equal(scheduleNote(['2027-01-06', '2027-01-10'], '2027-01-08'), 'next 2027-01-10');
  assert.equal(scheduleNote(undefined, '2027-01-08'), null);
});

test('seed merge: existing answers keep their place and name; new ones are appended; nicknames never stolen', () => {
  const r = mergeSeeds(
    ['Collis Café | Collis', 'Novack Café', 'Pine'],
    ['Collis Cafe | Collis Coffee', 'Lou’s Restaurant | Lou’s', 'Novack | Collis', 'Ramekin'],
    ['Hand Written Answer'],
  );
  assert.deepEqual(r.seed, ['Collis Café | Collis | Collis Coffee', 'Novack Café | Novack', 'Pine', 'Lou’s Restaurant | Lou’s', 'Ramekin']);
  assert.equal(r.added, 2, 'Lou’s and Ramekin');
  assert.equal(r.nicknamesAdded, 2, '"Collis Coffee"; "Novack" (the same café, read the way the game reads it); "Collis" stays with its owner');
  assert.equal(mergeSeeds([], ['Hand Written Answer | HWA'], ['Hand Written Answer']).alreadyAnswers, 1, 'already a hand-written answer');
});

test('rewriteHead changes only seed, notAnswers and lonePine, in any of the file shapes', () => {
  const marker = '# --- Harvested ---';
  const flowFile = `id: X\nlonePine: a\nnotAnswers: [old]\n# keep me\nseed: ["a", "b"]\nharvest: []\nanswers:\n${marker}\n  - { id: a }\n`;
  const out = rewriteHead(flowFile, marker, { seed: ['a', 'b', 'c | cc'], notAnswers: ['old', 'new'], lonePine: 'c' });
  assert.equal(out, `id: X\nlonePine: c\nnotAnswers: ["old", "new"]\n# keep me\nseed:\n  - "a"\n  - "b"\n  - "c | cc"\nharvest: []\nanswers:\n${marker}\n  - { id: a }\n`);
  const blockFile = `id: X\nlonePine: a\nnotAnswers: []\nseed:\n  - "a"\nharvest: []\nanswers:\n`;
  assert.match(rewriteHead(blockFile, marker, { seed: ['a', 'b'] }), /seed:\n {2}- "a"\n {2}- "b"\nharvest/);
  const handFile = `id: X\nlonePine: a\nnotAnswers: []\nanswers:\n  - id: a\n`;
  assert.match(rewriteHead(handFile, marker, { seed: ['z'] }), /seed:\n {2}- "z"\nanswers:\n {2}- id: a/, 'a seed is added before hand-written answers');
  assert.equal(rewriteHead(handFile, marker, {}), handFile, 'nothing asked, nothing changed');
});

test('import with id: adds to an existing prompt, keeps its hand-picked Lone Pine, and a rerun changes nothing', async () => {
  const dir = tempContent();
  const inboxFile = join(dir, 'inbox.yaml');
  writeFileSync(inboxFile, `
- id: ATH-0001
  text: "Name a varsity or club sport at Dartmouth"
  family: athletics
  seed: ["Ice hockey | puck", "Curling", "Sailing"]
  notAnswers: ["intramurals", "sailing"]
  lonePineCandidate: "Curling"
- id: PEOP-0001
  text: "Name a notable Dartmouth alum"
  family: people
  seed: ["Theodor Geisel | Dr. Seuss"]
  lonePineCandidate: "Theodor Geisel"
- id: ATH-0001
  text: "Name a duplicated item"
  family: athletics
  seed: ["x"]
- id: PLACE-0001
  text: "Name a place to eat"
  family: life
  seed: ["x"]
`);
  const beforeAth = readFileSync(join(dir, 'prompts', 'ATH-0001.yaml'), 'utf8');
  const beforePeop = readFileSync(join(dir, 'prompts', 'PEOP-0001.yaml'), 'utf8');
  const dry = await importBatch({ contentDir: dir, inboxFile, dry: true, offline: true, fetchImpl: never });
  assert.equal(readFileSync(join(dir, 'prompts', 'ATH-0001.yaml'), 'utf8'), beforeAth, 'dry run writes nothing');
  assert.ok(dry.invalid.some((s) => /appears twice/.test(s)) && dry.invalid.some((s) => /is family place/.test(s)));

  const r = await importBatch({ contentDir: dir, inboxFile, offline: true, fetchImpl: never });
  const ath = r.prompts.find((p) => p.id === 'ATH-0001')!;
  assert.equal(ath.update!.seedAdded, 1, 'Curling; ice hockey and sailing were already there');
  assert.equal(ath.update!.nicknamesAdded, 1, '"puck"');
  assert.deepEqual(ath.errors, []);
  assert.ok(ath.notes.some((n) => /"sailing" (is an answer here|is also a seed answer)/.test(n)), "a not-answer that is really an answer is dropped");
  const file = readFileSync(join(dir, 'prompts', 'ATH-0001.yaml'), 'utf8');
  assert.match(file, /^lonePine: curling$/m);
  assert.match(file, /^notAnswers: \["intramurals"\]$/m);
  assert.match(file, /- "ice hockey \| hockey \| puck"/, 'the existing canonical name is kept');
  assert.equal(file.split('\n').find((l) => l.startsWith('id:')), beforeAth.split('\n').find((l) => l.startsWith('id:')));
  assert.equal(readFileSync(join(dir, 'prompts', 'PEOP-0001.yaml'), 'utf8'), beforePeop, 'nothing new for PEOP-0001: untouched, hand-picked Lone Pine kept');

  const { bank } = compileContent(loadContent(dir).content);
  assert.equal(checkAnswer(bank.prompts['ATH-0001']!, 'curling').kind, 'accepted');
  assert.equal(checkAnswer(bank.prompts['ATH-0001']!, 'puck').kind, 'accepted');

  const again = await importBatch({ contentDir: dir, inboxFile, offline: true, fetchImpl: never });
  assert.ok(again.prompts.every((p) => p.notes.includes('nothing new to add')), 'a second run changes nothing');
  assert.equal(readFileSync(join(dir, 'prompts', 'ATH-0001.yaml'), 'utf8'), file);
});
