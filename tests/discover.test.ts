import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { isOfficial, isTrusted, populatePrompt } from '../scripts/harvest/build';
import { discoverSources, matchLibrary, ruleLine, searchCategories, topicWords, writeHarvest } from '../scripts/harvest/discover';
import { cacheKey, categoryMembers, wikipediaRedirects, MAX_REDIRECTS_PER_TITLE } from '../scripts/harvest/fetch';
import { isSiteNavigation } from '../scripts/harvest/names';
import { aboutNames, matchableAnswers, registryAliases, usesCampusAliases } from '../src/content/aliases';
import { compileContent } from '../src/content/compile';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { AnswerSchema, HarvestSchema, PromptSchema, resolveHarvest } from '../src/content/schema';
import { checkAnswer } from '../src/validate/check';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const real = loadContent(resolve('content')).content;
const library = real.library!;
const tmp = () => mkdtempSync(join(tmpdir(), 'discover-'));
function tempContent(): string {
  const dir = join(tmp(), 'content');
  cpSync(resolve('content'), dir, { recursive: true });
  return dir;
}
const pick = (t: string) => matchLibrary(t, '', library, { cacheDir: tmp() }).picked.map((p) => (p.rule as { use: string }).use);

test('topic words drop filler and add same-meaning spellings', () => {
  const w = topicWords('Name a Dartmouth alum who became a senator');
  assert.ok(w.includes('alum') && w.includes('alumni') && w.includes('senator'));
  assert.ok(!w.includes('dartmouth') && !w.includes('name') && !w.includes('became'));
});

test('library matching keeps only sources that cover the whole prompt', () => {
  assert.deepEqual(pick('Name a Dartmouth alum who became a senator'), ['wd-alumni-senators'], 'not every alum');
  assert.deepEqual(pick('Name a covered bridge near Hanover'), ['wd-uv-covered-bridges'], 'not every bridge, not all of NH');
  const vtLakes = pick('Name a lake in Vermont');
  assert.ok(vtLakes.length && vtLakes.every((id) => /vt/.test(id) && /lake/.test(id)), `only Vermont lakes: ${vtLakes}`);
  assert.ok(pick('Name a lake in New Hampshire').every((id) => /nh/.test(id) && /lake/.test(id)), '"New Hampshire" finds sources tagged NH');
  assert.deepEqual(pick('Name a Dr. Seuss book').sort(), ['cat-seuss-books', 'wiki-seuss-bibliography']);
  assert.deepEqual(pick('Name a Dartmouth varsity sport').sort(), ['wiki-big-green-headings', 'wiki-big-green-varsity']);
  assert.deepEqual(pick('Name something'), [], 'no topic, no sources');
});

test('library matching skips a source whose cached copy is known to be empty', () => {
  const cacheDir = tmp();
  writeFileSync(join(cacheDir, cacheKey(resolveHarvest({ use: 'cat-acappella' }, library))), '');
  const r = matchLibrary('Name a Dartmouth a cappella group', '', library, { cacheDir });
  assert.ok(!r.picked.some((p) => (p.rule as { use: string }).use === 'cat-acappella'));
  assert.match(r.skipped.join(' '), /cat-acappella/);
});

/** A small fake Wikipedia: search, categories of the hits, category members, redirects. */
function fakeWikipedia(calls: string[] = []) {
  return (async (url: string) => {
    calls.push(url);
    const u = decodeURIComponent(url);
    if (u.includes('list=search')) {
      return json({ query: { search: [
        { title: 'Dartmouth Aires', ns: 0 }, { title: 'Dartmouth Cords', ns: 0 }, { title: 'Dartmouth Sirens', ns: 0 }, { title: 'Dartmouth College', ns: 0 },
      ] } });
    }
    if (u.includes('prop=categories')) {
      const cat = (t: string) => ({ title: `Category:${t}` });
      return json({ query: { pages: [
        { title: 'Dartmouth Aires', categories: [cat('Collegiate a cappella groups'), cat('Dartmouth College student organizations'), cat('Musical groups established in 1946')] },
        { title: 'Dartmouth Cords', categories: [cat('Collegiate a cappella groups'), cat('Dartmouth College student organizations')] },
        { title: 'Dartmouth Sirens', categories: [cat('Collegiate a cappella groups'), cat('Dartmouth College student organizations')] },
        { title: 'Dartmouth College', categories: [cat('Dartmouth College'), cat('Colonial colleges')] },
      ] } });
    }
    if (u.includes('list=categorymembers')) {
      if (u.includes('Collegiate a cappella groups')) {
        return json({ query: { categorymembers: [
          { title: 'Dartmouth Aires', ns: 0 }, { title: 'Dartmouth Cords', ns: 0 }, { title: 'Dartmouth Sirens', ns: 0 },
          { title: 'Yale Whiffenpoofs', ns: 0 }, { title: 'Harvard Krokodiloes', ns: 0 },
        ] } });
      }
      if (u.includes('Dartmouth College student organizations')) {
        return json({ query: { categorymembers: [
          { title: 'Dartmouth Aires', ns: 0 }, { title: 'Dartmouth Cords', ns: 0 }, { title: 'Dartmouth Sirens', ns: 0 },
          { title: 'Dartmouth Outing Club', ns: 0 }, { title: 'The Dartmouth', ns: 0 },
        ] } });
      }
      return json({ query: { categorymembers: [] } });
    }
    if (u.includes('prop=redirects')) {
      assert.match(u, /rdshow=!fragment/);
      return json({ query: { pages: [{ title: 'Dartmouth Aires', redirects: [{ title: 'The Aires' }, { title: 'Dartmouth Aires (a cappella group)' }] }] } });
    }
    throw new Error(`unexpected ${url}`);
  }) as unknown as typeof fetch;
}

test('Wikipedia search finds a category intersection, and caches the search for offline reruns', async () => {
  const cacheDir = tmp();
  const calls: string[] = [];
  const live = await searchCategories('Name a Dartmouth a cappella group', '', { cacheDir, offline: false, fetchImpl: fakeWikipedia(calls) });
  assert.equal(live.picked.length, 1);
  const rule = live.picked[0]!.rule as { kind: string; category: string; intersect: string[] };
  assert.equal(rule.kind, 'category');
  assert.equal(rule.category, 'Collegiate a cappella groups');
  assert.deepEqual(rule.intersect, ['Dartmouth College student organizations']);
  assert.ok(!calls.some((c) => /Musical groups established/.test(decodeURIComponent(c))), 'bookkeeping categories are never used');

  const never = (async () => { throw new Error('no network'); }) as unknown as typeof fetch;
  const again = await searchCategories('Name a Dartmouth a cappella group', '', { cacheDir, offline: true, fetchImpl: never });
  assert.deepEqual(again.picked.map((p) => p.rule), live.picked.map((p) => p.rule));
  const none = await searchCategories('Name a Dartmouth a cappella group', '', { cacheDir: tmp(), offline: true, fetchImpl: never });
  assert.equal(none.picked.length, 0);
  assert.match(none.note ?? '', /no cached search/);
});

test('a category that names both Dartmouth and the topic is used directly', async () => {
  const f = (async (url: string) => {
    const u = decodeURIComponent(url);
    if (u.includes('list=search')) return json({ query: { search: [{ title: 'Category:Dartmouth Big Green football players', ns: 14 }, { title: 'Dartmouth Big Green football', ns: 0 }] } });
    if (u.includes('prop=categories')) return json({ query: { pages: [{ title: 'Dartmouth Big Green football', categories: [{ title: 'Category:Dartmouth Big Green football players' }] }] } });
    throw new Error(url);
  }) as unknown as typeof fetch;
  const r = await searchCategories('Name a Dartmouth football player', '', { cacheDir: tmp(), offline: false, fetchImpl: f });
  assert.deepEqual(r.picked.map((p) => (p.rule as { category: string }).category), ['Dartmouth Big Green football players']);
});

test('category intersection: only names in every category; existing cache keys are unchanged', async () => {
  const names = await categoryMembers('Collegiate a cappella groups', 0, fakeWikipedia());
  assert.equal(names.length, 5);
  const spec = HarvestSchema.parse({ source: 's', kind: 'category', category: 'Collegiate a cappella groups', intersect: ['Dartmouth College student organizations'] });
  const plain = HarvestSchema.parse({ source: 's', kind: 'category', category: 'Collegiate a cappella groups' });
  assert.notEqual(cacheKey(spec), cacheKey(plain), 'the intersection has its own cache file');
  const varsity = resolveHarvest({ use: 'wiki-big-green-varsity' }, library);
  assert.ok(existsSync(join('content', 'harvest-cache', cacheKey(varsity))), 'rules without intersect keep their existing cache file');
});

test('redirect lookups skip section redirects and cap how many one article gets', async () => {
  let url = '';
  const many = Array.from({ length: 40 }, (_, i) => ({ title: `Name ${String(i).padStart(2, '0')}` }));
  const f = (async (u: string) => { url = u; return json({ query: { pages: [{ title: 'Broad topic', redirects: many }] } }); }) as unknown as typeof fetch;
  const map = await wikipediaRedirects(['Broad topic'], f);
  assert.match(url, /rdshow=!fragment/);
  assert.equal(map['Broad topic']!.length, MAX_REDIRECTS_PER_TITLE);
});

test('trust: official pages are trusted only when the rule cuts out part of the page', () => {
  const page = (o: object) => HarvestSchema.parse({ source: 's', kind: 'page', ...o });
  assert.equal(isOfficial('https://students.dartmouth.edu/x'), true);
  assert.equal(isOfficial('https://dartmouth.edu.example.com/x'), false);
  assert.equal(isTrusted(page({ url: 'https://students.dartmouth.edu/x', between: ['A', 'B'] })), true);
  assert.equal(isTrusted(page({ url: 'https://students.dartmouth.edu/x', pattern: '(?<n>.+)' })), true);
  assert.equal(isTrusted(page({ url: 'https://students.dartmouth.edu/x', keep: 'Hall' })), false, 'keep alone is a filter, not a scope');
  assert.equal(isTrusted(page({ url: 'https://students.dartmouth.edu/x' })), false, 'a whole page is mostly menus');
  assert.equal(isTrusted(page({ url: 'https://example.com/x', between: ['A', 'B'] })), false, 'third-party pages stay untrusted');
  assert.equal(isTrusted(page({ url: 'https://example.com/x', trusted: true })), true);
  assert.equal(isTrusted(page({ url: 'https://students.dartmouth.edu/x', between: ['A', 'B'], trusted: false })), false);
  assert.equal(isTrusted(page({ url: 'https://example.com/x', trust: false, trusted: true })), true, 'trusted wins over trust');
  assert.ok(isSiteNavigation('Financial Aid') && isSiteNavigation('Skip to content') && !isSiteNavigation('Dartmouth Aires'));
});

test('a trusted official page adds its list directly, minus the site menus', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'LIFE-9101.yaml');
  writeFileSync(file, `id: LIFE-9101
text: Name a test official list item
family: life
shape: recall
slots: [3]
status: draft
lonePine: auto
notAnswers: []
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
seed: []
harvest:
  - { source: t-official, kind: page, url: "https://students.dartmouth.edu/list", pick: links, between: ["Our groups", "End of list"] }
answers: []
`);
  const html = '<a>Admissions</a><p>Our groups</p><a>Financial Aid</a><a>Dartmouth Aires</a><a>Dartmouth Cords</a><a>Dartmouth Sirens</a><p>End of list</p><a>Giving</a>';
  const f = (async () => new Response(html, { headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
  const r = await populatePrompt(file, { contentDir: dir, cacheDir: join(dir, 'harvest-cache'), dictPath: '/nope', offline: false, fetchImpl: f });
  assert.deepEqual([...r.accepted].sort(), ['Dartmouth Aires', 'Dartmouth Cords', 'Dartmouth Sirens'], 'menus inside the list are dropped too');
  assert.equal(r.review.length, 0);
});

test('hands-off: a fresh prompt discovers an intersection and populates real answers with aliases', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'LIFE-9102.yaml');
  writeFileSync(file, `id: LIFE-9102
text: Name a Dartmouth a cappella group
family: life
shape: recall
slots: [3]
status: draft
lonePine: auto
notAnswers: []
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
seed: []
harvest: []
answers:
`);
  const cacheDir = join(dir, 'harvest-cache');
  const { content } = loadContent(dir);
  const found = await discoverSources('Name a Dartmouth a cappella group', '', content.library ?? {}, { cacheDir, offline: false, fetchImpl: fakeWikipedia() });
  assert.ok(found.lines.some((l) => /intersect/.test(l) && /found:/.test(l)), 'the YAML line says why it was picked');
  assert.ok(writeHarvest(file, found.lines));
  const r = await populatePrompt(file, { contentDir: dir, cacheDir, dictPath: '/nope', offline: false, fetchImpl: fakeWikipedia() });
  assert.deepEqual([...r.accepted].sort(), ['Dartmouth Aires', 'Dartmouth Cords', 'Dartmouth Sirens'], 'only groups in both categories');
  assert.ok(r.citationsAdded.length >= 1);
  const prompt = PromptSchema.parse(parse(readFileSync(file, 'utf8')));
  assert.ok(prompt.answers.find((a) => a.canonical === 'Dartmouth Aires')!.aliases.includes('The Aires'), 'redirect became an alias');
  assert.ok(prompt.harvest.length >= 1);
  const lint = lintContent(loadContent(dir).content).filter((i) => i.level === 'error' && i.promptId === 'LIFE-9102');
  assert.deepEqual(lint, []);
});

test('discoverSources keeps --use ids first and never drops them', async () => {
  const never = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
  const r = await discoverSources('Name a Dartmouth varsity sport', '', library, { cacheDir: tmp(), offline: true, fetchImpl: never }, ['cat-big-green']);
  assert.equal((r.rules[0] as { use: string }).use, 'cat-big-green');
  assert.match(ruleLine({ use: 'x', found: 'library: a' }), /^ {2}- \{ use: "x", found: "library: a" \}$/);
});

test('alias registry: adds campus nicknames, but never where they would clash', () => {
  const a = (id: string, canonical: string, aliases: string[] = [], exactOnly = false) => AnswerSchema.parse({ id, canonical, aliases, exactOnly, signals: ['niche'] });
  const base = { family: 'place' as const, shape: 'recall' as const, fuzzy: true, notAnswers: [] as string[], text: 'Name a place to eat', scope: '' };
  const groups = [
    { names: ['Class of 1953 Commons', '53 Commons', 'FoCo'] },
    { names: ['Collis Center', 'Collis'] },
    { names: ['Collis Café', 'Collis'] },
    { names: ['Hopkins Center for the Arts', 'The Hop'] },
    { names: ['Leverone Field House', 'Leverone'], families: ['athletics' as const] },
  ];
  const prompt = { ...base, answers: [a('foco', 'FoCo'), a('cc', 'Collis Center'), a('cafe', 'Collis Café'), a('hop', 'Hopkins Center for the Arts'), a('hopshow', 'The Hop'), a('lev', 'Leverone Field House')] };
  const r = registryAliases(prompt, groups);
  assert.deepEqual(r.added.get('foco')!.sort(), ['53 Commons', 'Class of 1953 Commons']);
  assert.ok(!r.added.get('cc') && !r.added.get('cafe'), '"Collis" is claimed by two answers here, so neither gets it');
  assert.ok(!r.added.get('hop'), '"The Hop" is another answer’s own name');
  assert.ok(!r.added.get('lev'), 'group limited to athletics prompts');
  assert.deepEqual(new Set(r.skipped.map((s) => s.reason)), new Set(['contested', 'other-answer']));
  assert.ok(!registryAliases({ ...prompt, notAnswers: ['53 Commons'] }, groups).added.get('foco')!.includes('53 Commons'), 'never a not-answer');
  assert.ok(!registryAliases({ ...prompt, answers: [a('foco', 'FoCo', [], true)] }, groups).added.size, 'exactOnly answers get none');
  assert.ok(!registryAliases({ ...prompt, shape: 'wordplay' }, groups).added.size, 'word puzzles get none');
  const names = matchableAnswers(prompt, groups).find((m) => m.id === 'foco')!.names;
  assert.ok(names.includes('FoCo') && names.includes('53 Commons'));
});

test('alias registry stays off for prompts about names themselves, unless told otherwise', () => {
  assert.ok(aboutNames({ text: 'Name a former name of a Dartmouth building' }));
  assert.ok(aboutNames({ text: 'Name a person a hall is named after' }));
  assert.ok(aboutNames({ text: 'Name a Dartmouth acronym' }));
  assert.ok(!aboutNames({ text: 'Name a place to eat on campus' }));
  const hist = real.prompts.find((p) => p.prompt.id === 'HIST-0004')!.prompt;
  assert.equal(usesCampusAliases(hist), false, 'the current name must not count as a former name');
  assert.equal(registryAliases(hist, real.aliases ?? []).added.size, 0);
  assert.equal(usesCampusAliases({ ...hist, campusAliases: true }), true, 'the explicit field wins');
});

test('the real registry loads, adds nicknames across prompts, and the game accepts them', () => {
  assert.ok((real.aliases ?? []).length >= 25);
  const { bank } = compileContent(real);
  const eat = bank.prompts['PLACE-0001']!;
  const viaRegistry = checkAnswer(eat, 'Class of 1953 Commons');
  assert.equal(viaRegistry.kind, 'accepted');
  const errors = lintContent(real).filter((i) => i.level === 'error');
  assert.deepEqual(errors, [], 'no nickname creates a collision or matches a not-answer anywhere');
});
