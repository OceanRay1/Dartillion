import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { htmlToText, pickPage, pickWikitext, wikiSections } from '../scripts/harvest/extract';
import { cleanName, expandAliases, looksLikeJunk } from '../scripts/harvest/names';
import { MARKER, displayCase, isTrusted, populatePrompt, seedScore, signalsFor } from '../scripts/harvest/build';
import { cacheKey } from '../scripts/harvest/fetch';
import { compileContent } from '../src/content/compile';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { HarvestSchema, PromptSchema } from '../src/content/schema';
import { checkAnswer } from '../src/validate/check';

const H = (o: object) => HarvestSchema.parse({ source: 'x', kind: 'wikipedia', ...o });
const rules = { stripSuffixes: [' Hall'], stripPrefixes: ['Dartmouth '], person: false, acronyms: true };

const WIKI = `Intro [[Hanover, New Hampshire|Hanover]].
== Campus ==
* [[Baker-Berry Library]] – the main library<ref>x</ref>
* {{sortname|Fisher|Ames}} Hall
=== Dorms ===
* [[Mass Row]]
{| class="wikitable"
|-
| [[Occom Pond]] || 1900 || pond
|-
| Storrs Pond || 1950 ||
|}
== See also ==
* [[List of things]]
* [[Category:Ignored]]`;

test('wikitext: sections with subsections, links, bullets and table cells', () => {
  const campus = wikiSections(WIKI, ['campus']);
  assert.ok(campus.includes('Mass Row') && !campus.includes('List of things'));
  assert.deepEqual(pickWikitext(WIKI, H({ sections: ['Campus'], pick: 'bullets' })), ['Baker-Berry Library', 'Fisher Ames Hall', 'Mass Row']);
  assert.deepEqual(pickWikitext(WIKI, H({ sections: ['Campus'], pick: 'cells' })), ['Occom Pond', 'Storrs Pond']);
  assert.deepEqual(pickWikitext(WIKI, H({ pick: 'links' })).slice(0, 2), ['Hanover', 'Baker-Berry Library']);
  assert.ok(!pickWikitext(WIKI, H({ pick: 'links' })).some((n) => /Category/.test(n)));
});

test('pages: HTML becomes the same markdown dialect a saved copy uses', () => {
  const html = '<nav><a>Home</a></nav><h2>Dining</h2><ul><li><strong>FoCo</strong>: the main hall</li><li><a href="/x">Collis Caf&eacute;</a></li></ul><table><tr><td>Novack</td><td>Baker</td></tr></table><footer>©</footer>';
  const text = htmlToText(html);
  assert.ok(!text.includes('Home'), 'nav is dropped');
  assert.deepEqual(pickPage(text, { pick: 'bold' } as never), ['FoCo']);
  assert.deepEqual(pickPage(text, { pick: 'headings' } as never), ['Dining']);
  assert.deepEqual(pickPage(text, { pick: 'links' } as never), ['Collis Café']);
  assert.deepEqual(pickPage(text, { pick: 'cells' } as never), ['Novack']);
  assert.deepEqual(pickPage('intro\n**A:**\n**B:**\nAs you can see\n**C:**', { pick: 'bold', between: ['intro', 'As you can see'] } as never), ['A:', 'B:']);
});

test('names: cleaning, junk filtering, acronyms in parentheses', () => {
  const spec = HarvestSchema.parse({ source: 'x', kind: 'page' });
  assert.deepEqual(cleanName('Dartmouth Outing Club (DOC) – the largest club[3]', spec), { name: 'Dartmouth Outing Club', aliases: ['DOC'] });
  assert.equal(cleanName('Skip to main content', spec), null);
  assert.equal(cleanName('1995', spec), null);
  assert.equal(cleanName('Woccom:', spec)!.name, 'Woccom');
  assert.equal(cleanName('one two three four five six seven', spec), null);
});

test('spellings players type, for any topic', () => {
  const a = expandAliases('Dartmouth Russell Sage Hall', rules);
  for (const want of ['Russell Sage Hall', 'Dartmouth Russell Sage', 'DRSH']) assert.ok(a.includes(want), want);
  assert.ok(expandAliases('Mount Cardigan', { ...rules, acronyms: false }).includes('Mt Cardigan'));
  assert.ok(expandAliases('Mt. Cube', { ...rules, acronyms: false }).includes('Mount Cube'));
  assert.ok(expandAliases('Ben & Jerry’s', { ...rules, acronyms: false }).includes('Ben and Jerry’s'));
  assert.ok(expandAliases('ski races', { ...rules, acronyms: false }).includes('ski race'));
  assert.ok(expandAliases('the Hop', { ...rules, acronyms: false }).includes('Hop'));
});

test('rarity from evidence: starter-list position plus independent sources', () => {
  assert.deepEqual([0, 3, 6, 9].map((r) => seedScore(r, 10)), [3, 2, 1, 0]);
  assert.deepEqual(signalsFor(4, false), ['signature', 'campus_famous']);
  assert.deepEqual(signalsFor(3, false), ['campus_famous', 'media_staple']);
  assert.deepEqual(signalsFor(1, false), ['media_staple']);
  assert.deepEqual(signalsFor(0, false), ['niche']);
  assert.deepEqual(signalsFor(0, true), ['dictionary']);
});

function tempContent(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'harvest-')), 'content');
  cpSync(resolve(import.meta.dirname, '..', 'content'), dir, { recursive: true });
  return dir;
}

test('populate end to end: live sources, cache, offline rerun, hand-written answers win', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'PLACE-9001.yaml');
  writeFileSync(join(dir, 'sources.yaml'), readFileSync(join(dir, 'sources.yaml'), 'utf8') + `
t-wiki:\n  title: Test wiki page\n  publisher: Wikipedia\n  url: https://en.wikipedia.org/wiki/Test\n  accessed: 2026-12-15\n  reliability: tertiary
t-page:\n  title: Official test page\n  publisher: Dartmouth\n  url: https://home.dartmouth.edu/test\n  accessed: 2026-12-15\n  reliability: primary\n`);
  writeFileSync(file, `id: PLACE-9001
text: Name a test place
family: place
shape: recall
slots: [1]
status: draft
lonePine: auto
notAnswers: [nope place]
aliasRules: { stripSuffixes: [" Hall"] }
seed: ["Alpha Hall", "Beta Hall", "Gamma Hall"]
harvest:
  - { source: t-wiki, kind: wikipedia, page: "Test", pick: bullets }
  - { source: t-page, kind: page, url: "https://home.dartmouth.edu/test", pick: bullets, trust: true }
answers:
  - { id: alpha-curated, canonical: Alpha Hall, sources: [t-page], signals: [signature], note: hand-written }
`);
  const items = Array.from({ length: 34 }, (_, i) => `Place ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`);
  const fake = (async (url: string) => {
    if (url.includes('wikipedia.org')) return new Response(JSON.stringify({ parse: { wikitext: ['* [[Beta Hall]]', '* [[Nope Place]]', '* [[Coon]]', ...items.slice(0, 10).map((n) => `* [[${n}]]`)].join('\n') } }));
    return new Response(`<ul>${['Beta Hall', 'Gamma Hall', ...items].map((n) => `<li>${n}</li>`).join('')}</ul>`, { headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch;
  const opts = { contentDir: dir, cacheDir: join(dir, 'harvest-cache'), offline: false, fetchImpl: fake, dictPath: '/usr/share/hunspell/en_US.dic' };
  const r = await populatePrompt(file, opts);
  assert.deepEqual(r.sources.map((s) => [s.source, s.ok, s.from]), [['t-wiki', true, 'live'], ['t-page', true, 'live']]);
  if (r.status !== 'sourced') console.log('#ERRS', JSON.stringify(r.errors));
  assert.equal(r.status, 'sourced');
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(MARKER));
  const prompt = PromptSchema.parse(parse(text));
  assert.equal(prompt.answers.filter((a) => a.canonical === 'Alpha Hall').length, 1, 'the hand-written Alpha Hall is kept, not duplicated');
  assert.ok(!prompt.answers.some((a) => /nope|coon/i.test(a.canonical)), 'notAnswers and the blocklist are never harvested');
  const beta = prompt.answers.find((a) => a.canonical === 'Beta Hall')!;
  assert.deepEqual(beta.sources.sort(), ['dartillion-starter', 't-page', 't-wiki']);
  assert.equal(beta.verification, 'verified', 'an official page confirms it');
  assert.ok(beta.aliases.includes('Beta'), 'the generic rules add the short form');
  const lone = prompt.answers.find((a) => a.id === prompt.lonePine)!;
  assert.equal(lone.verification, 'verified');
  assert.ok(lone.fact && lone.fact.sources.includes('t-page'));
  const { content } = loadContent(dir);
  assert.deepEqual(lintContent(content).filter((i) => i.level === 'error'), []);
  const bank = compileContent(content).bank.prompts['PLACE-9001']!;
  assert.equal(checkAnswer(bank, 'beta').kind, 'accepted');

  // Cached now: an offline rerun gives the same file.
  const before = readFileSync(file, 'utf8');
  const again = await populatePrompt(file, { ...opts, offline: true, fetchImpl: (async () => { throw new Error('no network'); }) as unknown as typeof fetch });
  assert.deepEqual(again.sources.map((s) => s.from), ['cache', 'cache']);
  assert.equal(readFileSync(file, 'utf8'), before, 'idempotent');

  // A live failure falls back to the cache instead of failing.
  const flaky = await populatePrompt(file, { ...opts, fetchImpl: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch });
  assert.ok(flaky.sources.every((s) => s.ok && s.from === 'cache'));
  assert.match(cacheKey(HarvestSchema.parse({ source: 't-wiki', kind: 'wikipedia', page: 'Test' })), /^t-wiki-[0-9a-z]+\.txt$/);
});

test('evidence gate: one link on one website is never an answer; seeds, lists and two sites are', async () => {
  const dir = tempContent();
  const file = join(dir, 'prompts', 'PLACE-9002.yaml');
  writeFileSync(join(dir, 'sources.yaml'), readFileSync(join(dir, 'sources.yaml'), 'utf8') + `
g-wiki:\n  title: Test wiki page\n  publisher: Wikipedia\n  url: https://en.wikipedia.org/wiki/Test\n  accessed: 2026-12-15\n  reliability: tertiary
g-home:\n  title: Official home page\n  publisher: Dartmouth\n  url: https://home.dartmouth.edu/x\n  accessed: 2026-12-15\n  reliability: primary
g-home2:\n  title: Another page on the same site\n  publisher: Dartmouth\n  url: https://home.dartmouth.edu/y\n  accessed: 2026-12-15\n  reliability: primary\n`);
  writeFileSync(file, `id: PLACE-9002
text: Name a test sport
family: place
shape: recall
slots: [1]
status: draft
lonePine: auto
seed: ["Soccer", "Rowing", "Squash"]
harvest:
  - { source: g-wiki, kind: wikipedia, page: "Test", pick: links }
  - { source: g-home, kind: page, url: "https://home.dartmouth.edu/x", pick: links }
  - { source: g-home2, kind: page, url: "https://home.dartmouth.edu/y", pick: links }
answers: []
`);
  const fake = (async (url: string) => {
    if (url.includes('wikipedia.org')) return new Response(JSON.stringify({ parse: { wikitext: '[[Rowing]] [[Harvard University]] [[Polo]] [[Sailing]]' } }));
    // Same site twice: its menu ("Tickets", "Skip Ad") appears on both pages.
    return new Response('<a>Skip Ad</a><a>Tickets</a><a>Squash</a><a>Polo</a><a>Tickets</a>', { headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch;
  const r = await populatePrompt(file, { contentDir: dir, cacheDir: join(dir, 'harvest-cache'), offline: false, fetchImpl: fake, dictPath: '/nope' });
  const prompt = PromptSchema.parse(parse(readFileSync(file, 'utf8')));
  const names = prompt.answers.map((a) => a.canonical).sort();
  assert.deepEqual(names, ['Polo', 'Rowing', 'Soccer', 'Squash'], 'seeds, plus Polo (Wikipedia and Dartmouth agree)');
  assert.deepEqual(r.review.map((x) => x.name).sort(), ['Harvard University', 'Sailing', 'Tickets'], 'one site only, even if two of its pages repeat it');
  assert.ok(!names.includes('Skip Ad'));
  assert.ok(prompt.answers.find((a) => a.id === prompt.lonePine)!.sources.includes('dartillion-starter'), 'the Lone Pine is a seed answer');
  assert.ok(existsSync(join(dir, '..', 'reports', 'review', 'PLACE-9002.md')));
});

test('trust defaults: lists are trusted, links and web pages are not', () => {
  const t = (o: Record<string, unknown>) => isTrusted(HarvestSchema.parse({ source: 'x', ...o }));
  assert.equal(t({ kind: 'sparql', query: 'q' }), true);
  assert.equal(t({ kind: 'category', category: 'C' }), true);
  assert.equal(t({ kind: 'wikipedia', page: 'P', pick: 'cells' }), true);
  assert.equal(t({ kind: 'wikipedia', page: 'P', pick: 'links' }), false);
  assert.equal(t({ kind: 'page', url: 'https://a.edu', pick: 'bullets' }), false);
  assert.equal(t({ kind: 'page', url: 'https://a.edu', pick: 'links', trust: true }), true);
  assert.equal(looksLikeJunk('Skip Ad'), true);
  assert.equal(looksLikeJunk('2026 Jewish High Holiday Season'), true);
  assert.equal(looksLikeJunk('Dietary Concerns?'), true);
  assert.equal(looksLikeJunk('anthropology.department@dartmouth.edu'), true);
  assert.equal(looksLikeJunk('Ice hockey'), false);
  assert.equal(looksLikeJunk('A Cappella'), false);
  assert.equal(displayCase('ice hockey'), 'Ice hockey');
  assert.equal(displayCase('FoCo'), 'FoCo');
});
