import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { populatePrompt } from '../scripts/harvest/build';
import { ensureCitations, guessReliability, synthesizeCitation } from '../scripts/harvest/citations';
import { aliasFile, wikidataAltLabels, wikipediaRedirects } from '../scripts/harvest/fetch';
import { cleanRedirects } from '../scripts/harvest/names';
import { lintContent, STARTER_SOURCE } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { AnswerSchema, HarvestSchema, LibraryEntrySchema, PromptSchema, resolveHarvest } from '../src/content/schema';

function tempContent(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'aliases-')), 'content');
  cpSync(resolve(import.meta.dirname, '..', 'content'), dir, { recursive: true });
  return dir;
}
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test('redirect cleaning: keeps real other names, drops noise', () => {
  const out = cleanRedirects('Dartmouth Aires', [
    'The Aires', // keep
    'Aires (group)', // stripped to "Aires", which is "The Aires" once a leading "The" is ignored: dropped
    'Dartmouth Aires (a cappella) (2009)', // other parentheses: dropped
    'Dartmouth aires', // same as the answer once case is ignored
    'Aires Aires Aires Aires Aires Aires Aires Aires Aires Aires', // too long
    'List of Dartmouth a cappella groups',
    'Dartmouth Aires:history',
    '2009 Aires reunion', // starts with a year
    'DA', // acronym kept
    'xy', // two lowercase letters
    'The_Aires', // duplicate of the first once underscores go
    'Aires',
    'Big Green Aires (group)', // stripped and kept
  ]);
  assert.deepEqual(out, ['The Aires', 'DA', 'Big Green Aires']);
});

test('Wikipedia redirects: pages through continuations, skips disambiguation pages, never resolves a title through its own redirect', async () => {
  const calls: string[] = [];
  const fake = (async (url: string) => {
    calls.push(url);
    assert.match(url, /rdlimit=50/);
    assert.match(url, /rdnamespace=0/);
    if (!url.includes('rdcontinue')) {
      return json({
        query: {
          normalized: [{ from: 'dartmouth aires', to: 'Dartmouth aires' }],
          pages: [
            { title: 'Dartmouth Aires', redirects: [{ title: 'The Aires' }] },
            { title: 'Smith', pageprops: { disambiguation: '' }, redirects: [{ title: 'Smyth' }] },
          ],
        },
        continue: { rdcontinue: '123|456', continue: '||' },
      });
    }
    assert.match(url, /rdcontinue=123%7C456/);
    return json({ query: { pages: [{ title: 'Dartmouth Aires', redirects: [{ title: 'Aires' }] }, { title: 'Smith' }] } });
  }) as unknown as typeof fetch;
  const map = await wikipediaRedirects(['Dartmouth Aires', 'Smith', 'Bad|Title'], fake);
  assert.deepEqual(map, { 'Dartmouth Aires': ['Aires', 'The Aires'] });
  assert.equal(calls.length, 2);
  assert.ok(!calls[0]!.includes('Bad%7CTitle'), 'titles with | are never sent');
});

test('Wikidata alternative labels come back keyed by the item’s label', async () => {
  const fake = (async (url: string) => {
    assert.match(decodeURIComponent(url), /VALUES \?item \{ wd:Q1 wd:Q2 \}/);
    return json({ results: { bindings: [
      { item: { value: 'http://www.wikidata.org/entity/Q1' }, alt: { value: 'Big Green' } },
      { item: { value: 'http://www.wikidata.org/entity/Q1' }, alt: { value: 'The Green' } },
      { item: { value: 'http://www.wikidata.org/entity/Q2' }, alt: { value: 'Hanover' } },
    ] } });
  }) as unknown as typeof fetch;
  const map = await wikidataAltLabels(new Map([['Q1', 'Dartmouth'], ['Q2', 'Hanover town']]), fake);
  assert.deepEqual(map, { Dartmouth: ['Big Green', 'The Green'], 'Hanover town': ['Hanover'] });
});

test('library sources collect aliases by default; inline rules and pages do not; either can be overridden', () => {
  const entry = (o: object) => LibraryEntrySchema.parse({ about: 'Something here', topics: ['t'], ...o });
  const library = {
    'cat-x': entry({ kind: 'category', category: 'Things' }),
    'cat-off': entry({ kind: 'category', category: 'Things', aliases: false }),
    'page-x': entry({ kind: 'page', url: 'https://example.com/a' }),
  };
  assert.equal(resolveHarvest({ use: 'cat-x' }, library).aliases, true);
  assert.equal(resolveHarvest({ use: 'cat-off' }, library).aliases, false);
  assert.equal(resolveHarvest({ use: 'cat-x', aliases: false }, library).aliases, false);
  assert.equal(resolveHarvest({ use: 'page-x' }, library).aliases, undefined);
  assert.equal(HarvestSchema.parse({ source: 's', kind: 'category', category: 'C' }).aliases, undefined, 'inline rules stay off');
  const real = loadContent(resolve('content')).content.library!;
  assert.equal(resolveHarvest({ use: 'cat-alumni' }, real).aliases, true);
});

test('citations: a library entry’s own citation wins, otherwise one is worked out from the rule; dry runs never write', () => {
  const dir = tempContent();
  const { content } = loadContent(dir);
  content.library = {
    ...content.library,
    'lib-own': LibraryEntrySchema.parse({ kind: 'page', url: 'https://example.org/x', about: 'Has its own citation', topics: ['t'], citation: { title: 'Their own title', publisher: 'Example Org', url: 'https://example.org/x', reliability: 'primary' } }),
    'lib-wiki': LibraryEntrySchema.parse({ kind: 'wikipedia', page: 'Hood Museum of Art', about: 'A wiki page', topics: ['t'] }),
    'lib-page': LibraryEntrySchema.parse({ kind: 'page', url: 'https://www.thedartmouth.com/news', about: 'The paper', topics: ['t'] }),
  };
  const before = readFileSync(join(dir, 'sources.yaml'), 'utf8');
  assert.deepEqual(ensureCitations(content, [{ use: 'lib-own' }, { use: 'lib-wiki' }, { use: 'lib-page' }], { contentDir: dir, dry: true, today: '2026-12-16' }).sort(), ['lib-own', 'lib-page', 'lib-wiki']);
  assert.equal(readFileSync(join(dir, 'sources.yaml'), 'utf8'), before, 'a dry run leaves the file alone');

  const fresh = loadContent(dir).content;
  fresh.library = content.library;
  const added = ensureCitations(fresh, [{ use: 'lib-own' }, { use: 'lib-wiki' }, { use: 'lib-page' }], { contentDir: dir, today: '2026-12-16' });
  assert.equal(added.length, 3);
  assert.deepEqual(ensureCitations(fresh, [{ use: 'lib-own' }], { contentDir: dir }), [], 'nothing added twice');
  const sources = parse(readFileSync(join(dir, 'sources.yaml'), 'utf8')) as Record<string, { title: string; reliability: string; accessed: string; url: string }>;
  assert.equal(sources['lib-own']!.title, 'Their own title');
  assert.equal(sources['lib-own']!.accessed, '2026-12-16');
  assert.equal(sources['lib-wiki']!.url, 'https://en.wikipedia.org/wiki/Hood_Museum_of_Art');
  assert.equal(sources['lib-wiki']!.reliability, 'tertiary');
  assert.equal(sources['lib-page']!.reliability, 'student_press');
  assert.ok(readFileSync(join(dir, 'sources.yaml'), 'utf8').includes('# Added automatically on 2026-12-16'));
  loadContent(dir); // still a valid sources file

  assert.equal(guessReliability('students.dartmouth.edu'), 'primary');
  assert.equal(guessReliability('example.com'), 'secondary');
  assert.equal(synthesizeCitation(HarvestSchema.parse({ source: 'x', kind: 'category', category: 'Category:Rivers of Vermont' }), '2026-12-16')!.url, 'https://en.wikipedia.org/wiki/Category:Rivers_of_Vermont');
});

test('populate end to end: redirects become aliases, collisions drop, the citation is added, offline reuses the cache', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'LIFE-9001.yaml');
  writeFileSync(file, `id: LIFE-9001
text: Name a test a cappella group
family: life
shape: recall
slots: [3]
status: draft
lonePine: auto
notAnswers: []
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
seed: []
harvest:
  - { source: t-cat, kind: category, category: "Test groups", aliases: true }
answers: []
`);
  let calls = 0;
  const live = (async (url: string) => {
    calls += 1;
    if (url.includes('list=categorymembers')) return json({ query: { categorymembers: [{ title: 'Dartmouth Aires', ns: 0 }, { title: 'Dartmouth Cords', ns: 0 }, { title: 'Dartmouth Sirens', ns: 0 }] } });
    assert.match(url, /prop=redirects/);
    return json({ query: { pages: [
      { title: 'Dartmouth Aires', redirects: [
        { title: 'Big Green Aires' }, // kept
        { title: 'Aires (group)' }, // kept as "Aires"
        { title: 'Dartmouth Cords' }, // another answer's own name: dropped
        { title: 'Sirens' }, // claimed by two answers: dropped for both
        { title: 'A very long redirect name that goes on far past fifty characters total' }, // too long
      ] },
      { title: 'Dartmouth Cords', redirects: [{ title: 'The Cords' }, { title: 'Sirens' }] },
      { title: 'Dartmouth Sirens', redirects: [{ title: 'Sirens' }] },
    ] } });
  }) as unknown as typeof fetch;
  const opts = { contentDir: dir, cacheDir: join(dir, 'harvest-cache'), dictPath: '/nope' };

  const dry = await populatePrompt(file, { ...opts, offline: false, dry: true, fetchImpl: live });
  assert.deepEqual(dry.citationsAdded, ['t-cat']);
  assert.ok(!readFileSync(join(dir, 'sources.yaml'), 'utf8').includes('t-cat:'), 'a dry run does not touch sources.yaml');

  const r = await populatePrompt(file, { ...opts, offline: false, fetchImpl: live });
  assert.deepEqual(r.citationsAdded, ['t-cat']);
  assert.ok(readFileSync(join(dir, 'sources.yaml'), 'utf8').includes('t-cat:'));
  const prompt = PromptSchema.parse(parse(readFileSync(file, 'utf8')));
  const by = Object.fromEntries(prompt.answers.map((a) => [a.canonical, a.aliases]));
  assert.ok(by['Dartmouth Aires']!.includes('Big Green Aires'));
  assert.ok(by['Dartmouth Aires']!.includes('Aires'));
  assert.ok(!by['Dartmouth Aires']!.includes('Dartmouth Cords'), 'never another answer’s name');
  assert.ok(!by['Dartmouth Aires']!.some((a) => a.length > 50));
  assert.ok(by['Dartmouth Cords']!.includes('The Cords'));
  for (const name of Object.keys(by)) assert.ok(!by[name]!.includes('Sirens'), 'two answers claimed it, so neither gets it');
  assert.equal(r.aliasesAdded, 3);
  assert.ok(existsSync(aliasFile(HarvestSchema.parse({ source: 't-cat', kind: 'category', category: 'Test groups', aliases: true }), { cacheDir: opts.cacheDir })));

  // Offline: no network at all, and the same aliases come back from the cache.
  const before = calls;
  const never = (async () => { throw new Error('network used offline'); }) as unknown as typeof fetch;
  const again = await populatePrompt(file, { ...opts, offline: true, fetchImpl: never });
  assert.equal(calls, before);
  assert.equal(again.aliasesAdded, 3);
  assert.equal(again.sources[0]!.aliases, 3);
});

test('a failed redirect lookup never loses the answers; the cached aliases are used', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'LIFE-9002.yaml');
  writeFileSync(file, `id: LIFE-9002
text: Name a test a cappella group
family: life
shape: recall
slots: [3]
status: draft
lonePine: auto
notAnswers: []
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
seed: []
harvest:
  - { source: t-cat2, kind: category, category: "Other groups", aliases: true }
answers: []
`);
  const fake = (async (url: string) => {
    if (url.includes('list=categorymembers')) return json({ query: { categorymembers: [{ title: 'Dartmouth Aires', ns: 0 }] } });
    return new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  const r = await populatePrompt(file, { contentDir: dir, cacheDir: join(dir, 'harvest-cache'), dictPath: '/nope', offline: false, fetchImpl: fake });
  assert.deepEqual(r.accepted, ['Dartmouth Aires']);
  assert.match(r.sources[0]!.warning ?? '', /redirect lookup failed/);
});

test('lint: seed answers that nothing else backs up get one warning per prompt', () => {
  const { content } = loadContent(resolve('content'));
  const base = content.prompts.find((p) => p.prompt.id === 'PLACE-0002')!;
  const a = (id: string, sources: string[], verification: 'verified' | 'needs_check' = 'needs_check') =>
    AnswerSchema.parse({ id, canonical: id.toUpperCase(), signals: ['niche'], sources, verification });
  const answers = [
    ...base.prompt.answers.filter((x) => !x.sources.includes(STARTER_SOURCE)),
    a('lone-seed', [STARTER_SOURCE]),
    a('backed-seed', [STARTER_SOURCE, 'dartmouth-residential-life']),
    a('checked-seed', [STARTER_SOURCE], 'verified'),
    a('from-page', ['dartmouth-residential-life']),
  ];
  const warns = (ans: typeof answers) =>
    lintContent({ ...content, prompts: [{ ...base, prompt: { ...base.prompt, answers: ans } }] }).filter((i) => i.code === 'seed-unbacked' && i.promptId === 'PLACE-0002');
  const one = warns(answers);
  assert.equal(one.length, 1);
  assert.equal(one[0]!.level, 'warn');
  assert.match(one[0]!.message, /1 of 3 seed answers/);
  assert.match(one[0]!.message, /LONE-SEED/);
  assert.ok(!/BACKED-SEED|CHECKED-SEED|FROM-PAGE/.test(one[0]!.message));
  assert.equal(warns(answers.filter((x) => x.id !== 'lone-seed')).length, 0);
});
