import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { buildIndex } from '../src/answers/matcher';
import { populatePrompt } from '../scripts/harvest/build';
import { coverage } from '../scripts/harvest/coverage';
import { searchWikidata, topicPhrase, wikidataQuery } from '../scripts/harvest/discover';
import { factSentence, wikipediaSummaries } from '../scripts/harvest/fetch';
import { compileContent } from '../src/content/compile';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { promptTraps, rejectKeys, trapInputs } from '../src/content/negatives';
import { AnswerSchema, PromptSchema } from '../src/content/schema';
import { checkAnswer } from '../src/validate/check';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const tmp = () => mkdtempSync(join(tmpdir(), 'phase2-'));
const real = loadContent(resolve('content')).content;

test('fact sentences: first sentence, no parentheticals, within the reveal’s length', () => {
  assert.equal(factSentence('The Dartmouth Aires (often just the Aires) is an all-male a cappella group at Dartmouth College. It was founded in 1946.'),
    'The Dartmouth Aires is an all-male a cappella group at Dartmouth College.');
  assert.equal(factSentence('Theodor Seuss Geisel (/ˈɡaɪzəl/; March 2, 1904 – September 24, 1991) was an American children’s author. He wrote books.'),
    'Theodor Seuss Geisel was an American children’s author.');
  assert.equal(factSentence('Mercury may refer to: a planet, an element'), null);
  assert.equal(factSentence('Short.'), null);
  assert.equal(factSentence(`A ${'very '.repeat(60)}long sentence.`), null);
});

test('summaries follow redirects, skip disambiguation and missing pages, and cache for offline', async () => {
  const cacheDir = tmp();
  let calls = 0;
  const f = (async (url: string) => {
    calls += 1;
    assert.match(url, /prop=extracts/);
    return json({ query: {
      redirects: [{ from: 'The Aires', to: 'Dartmouth Aires' }],
      pages: [
        { title: 'Dartmouth Aires', extract: 'The Dartmouth Aires is an a cappella group. More.' },
        { title: 'Pine', extract: 'Pine may refer to many things.', pageprops: { disambiguation: '' } },
        { title: 'Nowhere Thing', missing: true },
      ],
    } });
  }) as unknown as typeof fetch;
  const r = await wikipediaSummaries(['The Aires', 'Pine', 'Nowhere Thing'], { cacheDir, offline: false, fetchImpl: f });
  assert.equal(r['The Aires']!.title, 'Dartmouth Aires');
  assert.equal(r['Pine'], null);
  assert.equal(r['Nowhere Thing'], null);
  const never = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
  const again = await wikipediaSummaries(['The Aires'], { cacheDir, offline: true, fetchImpl: never });
  assert.equal(again['The Aires']!.title, 'Dartmouth Aires');
  assert.equal(calls, 1);
});

function lonePinePrompt(dir: string, id: string, members: string[]): string {
  const file = join(dir, 'prompts', `${id}.yaml`);
  writeFileSync(file, `id: ${id}
text: Name a test group
family: life
shape: recall
slots: [3]
status: draft
lonePine: auto
notAnswers: []
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
seed: []
harvest:
  - { source: t-groups-${id.toLowerCase()}, kind: category, category: "Groups ${id}" }
answers: []
`);
  void members;
  return file;
}

test('the Lone Pine gets its Wikipedia lead as its fact, cited, only when the article is about it', async () => {
  const dir = join(tmp(), 'content');
  cpSync(resolve('content'), dir, { recursive: true });
  const cacheDir = join(dir, 'harvest-cache');
  const members = ['Dartmouth Aires', 'Dartmouth Cords', 'Dartmouth Sirens'];
  const wiki = (lead: (t: string) => { title: string; extract: string } | null) => (async (url: string) => {
    if (url.includes('list=categorymembers')) return json({ query: { categorymembers: members.map((title) => ({ title, ns: 0 })) } });
    if (url.includes('prop=extracts')) {
      const titles = decodeURIComponent(/titles=([^&]+)/.exec(url)![1]!).split('|');
      return json({ query: { pages: titles.map((t) => lead(t) ?? { title: t, missing: true }) } });
    }
    throw new Error(url);
  }) as unknown as typeof fetch;

  const good = lonePinePrompt(dir, 'LIFE-9201', members);
  const r = await populatePrompt(good, { contentDir: dir, cacheDir, dictPath: '/nope', offline: false, fetchImpl: wiki((t) => ({ title: t, extract: `${t} is a singing group at Dartmouth College. It sings.` })) });
  assert.equal(r.lonePineFact, 'summary');
  const p = PromptSchema.parse(parse(readFileSync(good, 'utf8')));
  const lone = p.answers.find((a) => a.id === p.lonePine)!;
  assert.match(lone.fact!.text, /is a singing group at Dartmouth College\.$/);
  assert.ok(!/It sings/.test(lone.fact!.text));
  const src = lone.fact!.sources[0]!;
  assert.match(readFileSync(join(dir, 'sources.yaml'), 'utf8'), new RegExp(`${src}:`), 'the article is cited');

  const wrong = lonePinePrompt(dir, 'LIFE-9202', members);
  const r2 = await populatePrompt(wrong, { contentDir: dir, cacheDir: join(dir, 'cache2'), dictPath: '/nope', offline: false, fetchImpl: wiki(() => ({ title: 'Something Else Entirely', extract: 'Something Else Entirely is unrelated. Yes.' })) });
  assert.equal(r2.lonePineFact, 'listed', 'an article about something else is never used');
  assert.deepEqual(lintContent(loadContent(dir).content).filter((i) => i.level === 'error' && /LIFE-920/.test(i.promptId ?? '')), []);
});

test('trap inputs come from the question; partial matches become rejects, real names don’t', () => {
  assert.deepEqual(trapInputs({ text: 'Name a Dartmouth a cappella group' }).sort(), ['a cappella group', 'cappella', 'dartmouth', 'dartmouth a cappella group', 'group'].sort());
  const a = (id: string, canonical: string) => AnswerSchema.parse({ id, canonical, signals: ['niche'] });
  const prompt = { text: 'Name a covered bridge or a town', shape: 'recall' as const, notAnswers: ['Glee'], answers: [a('hall', 'Hall Covered Bridge'), a('town', 'Town')] };
  const { index } = buildIndex(prompt.answers.map((x) => ({ id: x.id, names: [x.canonical] })));
  const traps = promptTraps(prompt, index);
  assert.ok(traps.some((t) => t.input === 'covered' && t.answerId === 'hall'), '"covered" (from the question) would have matched Hall Covered Bridge');
  assert.ok(!traps.some((t) => t.input === 'town'), '"town" is an answer’s own name: not a trap');
  // The matcher already ignores "Dartmouth" as a type word, so it is never a trap on its own.
  const aires = buildIndex([{ id: 'aires', names: ['Dartmouth Aires'] }]).index;
  assert.ok(!promptTraps({ text: 'Name a Dartmouth a cappella group', shape: 'recall' }, aires).some((t) => t.input === 'dartmouth'));
  assert.ok(rejectKeys(prompt, index).includes('glee'), 'notAnswers are rejected at runtime too');
  assert.deepEqual(promptTraps({ ...prompt, shape: 'wordplay' }, index), []);
});

test('the game rejects traps and notAnswers; real answers still score', () => {
  const { bank } = compileContent(real);
  const waters = bank.prompts['OUT-0002']!;
  assert.ok(waters.rejects?.length, 'OUT-0002 has traps from its own question');
  assert.equal(checkAnswer(waters, 'minutes').kind, 'miss', '"minutes" (from the question) used to sound like Lake Sunapee');
  assert.equal(checkAnswer(waters, 'Occom Pond').kind, 'accepted');
  for (const { prompt } of real.prompts) {
    for (const n of prompt.notAnswers) assert.notEqual(checkAnswer(bank.prompts[prompt.id]!, n).kind, 'accepted', `${prompt.id}: "${n}"`);
  }
});

test('Wikidata tier: a class named like the topic, with 3+ Dartmouth items, becomes a query', async () => {
  assert.equal(topicPhrase('Name a Dartmouth a cappella group'), 'a cappella group');
  assert.equal(topicPhrase('Name an Ivy League school'), 'Ivy League school');
  assert.match(wikidataQuery('Q123'), /wd:Q123 \. \?item wdt:P361\|.*wd:Q49116/);
  const fake = (n: number) => (async (url: string) => {
    if (url.includes('wbsearchentities')) return json({ search: [{ id: 'Q9', label: 'a cappella groups' }, { id: 'Q1', label: 'a cappella group' }, { id: 'Q2', label: 'cappella' }] });
    assert.match(decodeURIComponent(url), /COUNT/);
    return json({ results: { bindings: [{ n: { value: String(n) } }] } });
  }) as unknown as typeof fetch;
  const cacheDir = tmp();
  const r = await searchWikidata('Name a Dartmouth a cappella group', { cacheDir, offline: false, fetchImpl: fake(5) });
  assert.equal(r.picked.length, 1);
  const rule = r.picked[0]!.rule as { kind: string; query: string };
  assert.equal(rule.kind, 'sparql');
  assert.match(rule.query, /wd:Q9|wd:Q1/, 'only classes whose label is the topic (plural or not)');
  assert.ok(!/wd:Q2\b/.test(rule.query));
  const offline = await searchWikidata('Name a Dartmouth a cappella group', { cacheDir, offline: true, fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch });
  assert.deepEqual(offline.picked.map((p) => p.rule), r.picked.map((p) => p.rule), 'cached');
  const few = await searchWikidata('Name a Dartmouth a cappella group', { cacheDir: tmp(), offline: false, fetchImpl: fake(2) });
  assert.equal(few.picked.length, 0, 'fewer than 3 items: not used');
});

test('coverage report: trusted answers, seed-only answers, sources that add nothing', () => {
  const eat = real.prompts.find((p) => p.prompt.id === 'PLACE-0001')!.prompt;
  const c = coverage(eat, real.library ?? {});
  assert.equal(c.seedOnly + c.fromTrusted <= eat.answers.length, true);
  assert.ok(c.line.startsWith('Coverage: '));
  const streets = real.prompts.find((p) => p.prompt.id === 'UV-0002')!.prompt;
  assert.ok(coverage(streets, real.library ?? {}).fromTrusted > 100, 'OpenStreetMap streets are a trusted list');
});

test('lint: 0 errors on the real content, with traps and placeholder facts reported as warnings', () => {
  const issues = lintContent(real);
  assert.deepEqual(issues.filter((i) => i.level === 'error'), []);
  assert.ok(issues.some((i) => i.code === 'prompt-word-match'));
  assert.ok(issues.some((i) => i.code === 'lone-pine-fact-placeholder'));
});
