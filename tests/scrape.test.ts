import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { PromptSchema } from '../src/content/schema';
import { cleanTitle, parseAlumniWikitext, parseCategory, parseSnapshotTsv, parseSparql, personAliases, planAppend, rarityFor, scrape } from '../scripts/scrape-dartmouth';

const WIKITEXT = `Intro text.
==Academia==
{| class="wikitable sortable"
! Name !! Year/degree !! Notability !! Reference
|-
| {{sortname|Carmen|Fixturedale}} || 1811 || President of Phillips Exeter Academy || <ref>x</ref>
|-
| [[Dana Fixturedale (professor)|Dana Fixturedale]] || 1773 || Professor of Latin ||
|-
| [[Elliot Fixturedale]] || || Physicist ||
|}
==Fictional alumni==
{| class="wikitable"
|-
| [[Michael Corleone]] || 1942 || Character ||
|}`;

test('wikitext tables: sortname and links, years, fictional section excluded', () => {
  assert.deepEqual(parseAlumniWikitext(WIKITEXT), [
    { name: 'Carmen Fixturedale', year: 1811, source: 'list' },
    { name: 'Dana Fixturedale', year: 1773, source: 'list' },
    { name: 'Elliot Fixturedale', source: 'list' },
  ]);
});

test('category, SPARQL and snapshot parsing', () => {
  assert.deepEqual(parseCategory({ query: { categorymembers: [{ title: 'Jake Tapper', ns: 0 }, { title: 'List of Dartmouth people', ns: 0 }, { title: 'Category:X', ns: 14 }] } }), [{ name: 'Jake Tapper', source: 'category' }]);
  const sparql = { results: { bindings: [
    { label: { value: 'Mindy Kaling' }, links: { value: '64' } },
    { label: { value: 'Q123456' }, links: { value: '1' } },
    { label: { value: 'Etna (Hanover, New Hampshire)' }, links: { value: '3' } },
  ] } };
  assert.deepEqual(parseSparql(sparql, 'places').map((f) => f.name), ['Mindy Kaling', 'Etna']);
  assert.deepEqual(parseSnapshotTsv('# c\nA B\t1999\tBusiness\nC D\t\tArt\nE F\t1942\tFictional'), [
    { name: 'A B', year: 1999, source: 'list' },
    { name: 'C D', source: 'list' },
  ]);
  assert.equal(cleanTitle('Robert Smith (physician)'), 'Robert Smith');
});

test('aliases a player would type, never initial-only forms', () => {
  assert.deepEqual(personAliases('Edward Norton Lorenz'), ['Edward Lorenz', 'Ed Lorenz']);
  assert.deepEqual(personAliases('Louis V. Gerstner Jr.'), ['Louis V. Gerstner', 'Louis Gerstner']);
  assert.deepEqual(personAliases('Timothy Geithner'), ['Tim Geithner']);
  assert.deepEqual(personAliases('Jeffrey R. Immelt'), ['Jeffrey Immelt', 'Jeff Immelt']);
  assert.deepEqual(personAliases('T. J. Rodgers'), []);
  assert.deepEqual(personAliases('Jake Tapper'), []);
});

test('rarity comes from data: Wikipedia editions, else class year', () => {
  assert.deepEqual(rarityFor({ name: 'x', sitelinks: 80, source: 'wikidata' }).signals, ['famous_outside']);
  assert.deepEqual(rarityFor({ name: 'x', sitelinks: 30, source: 'wikidata' }).signals, ['known_outside']);
  assert.deepEqual(rarityFor({ name: 'x', sitelinks: 4, source: 'wikidata' }).signals, ['niche']);
  assert.deepEqual(rarityFor({ name: 'x', year: 1999, source: 'list' }).signals, ['known_outside']);
  assert.deepEqual(rarityFor({ name: 'x', year: 1820, source: 'list' }).signals, ['known_outside', 'archival']);
  assert.deepEqual(rarityFor({ name: 'x', sitelinks: 3, source: 'places' }).signals, ['regional', 'niche']);
});

const CONTENT = resolve(import.meta.dirname, '..', 'content');
const peop = PromptSchema.parse(parse(readFileSync(join(CONTENT, 'prompts', 'PEOP-0001.yaml'), 'utf8')));

test('planAppend skips names the prompt already takes, blocked names, duplicates and single names', () => {
  const { added } = planAppend(peop, [
    { name: 'Mindy Kaling', source: 'list' },           // curated
    { name: 'Eleazar Wheelock', source: 'list' },       // notAnswers
    { name: 'Avery Fixturedale', year: 2013, source: 'list' },
    { name: 'Avery Fixturedale', sitelinks: 30, source: 'wikidata' },
    { name: 'Madonna', source: 'category' },            // single name
  ]);
  assert.deepEqual(added, ['Avery Fixturedale']);
  const { lines } = planAppend(peop, [{ name: 'Avery Fixturedale', year: 2013, source: 'list' }, { name: 'Avery Fixturedale', sitelinks: 30, source: 'wikidata' }]);
  const twins = planAppend(peop, [{ name: 'Quinn Fixturedale', source: 'list' }, { name: 'Quinn B. Fixturedale', source: 'list' }]);
  assert.match(twins.lines.find((l) => l.includes('"Quinn B. Fixturedale"'))!, /aliases: \[\]/, 'an exact name beats another person’s shortened form');
  assert.match(lines[0]!, /signals: \[known_outside\], note: "30 Wikipedia editions."/, 'fame data wins over class year');
});

function tempContent(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'scrape-')), 'content');
  cpSync(CONTENT, dir, { recursive: true });
  return dir;
}

test('live path against recorded API shapes: appends, sources, lint-clean, idempotent', async () => {
  const dir = tempContent();
  const calls: string[] = [];
  const fakeFetch = (async (url: string) => {
    calls.push(url);
    const body = url.includes('action=parse')
      ? { parse: { wikitext: WIKITEXT } }
      : url.includes('categorymembers')
        ? { query: { categorymembers: [{ title: 'Avery Fixturedale', ns: 0 }, { title: 'Blake Fixturedale', ns: 0 }] } }
        : url.includes('wikibase%3Aaround')
          ? { results: { bindings: [{ label: { value: 'Fixturedale Corners' }, links: { value: '2' } }, { label: { value: 'Hanover' }, links: { value: '60' } }, { label: { value: 'Lebanon' }, links: { value: '40' } }] } }
          : { results: { bindings: [{ label: { value: 'Avery Fixturedale' }, links: { value: '30' } }] } };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  const result = await scrape({ today: '2027-01-09', fetchImpl: fakeFetch, contentDir: dir, log: () => undefined });
  assert.equal(calls.length, 4);
  assert.ok(calls.every((u) => u.startsWith('https://en.wikipedia.org/w/api.php') || u.startsWith('https://query.wikidata.org/sparql')));
  assert.deepEqual(result['PEOP-0001']!.sort(), ['Avery Fixturedale', 'Blake Fixturedale', 'Carmen Fixturedale', 'Dana Fixturedale', 'Elliot Fixturedale']);
  assert.deepEqual(result['UV-0001'], ['Fixturedale Corners'], 'Hanover is blocked; Lebanon is already an answer');

  const { content, issues } = loadContent(dir);
  const errors = [...issues, ...lintContent(content)].filter((i) => i.level === 'error');
  assert.deepEqual(errors, []);
  assert.ok(content.sources['wikidata-upper-valley-places']);
  const again = await scrape({ today: '2027-01-06', fetchImpl: fakeFetch, contentDir: dir, log: () => undefined });
  assert.deepEqual(again, { 'PEOP-0001': [], 'UV-0001': [] }, 'a second run adds nothing');
});

test('a failing source is skipped, not fatal', async () => {
  const dir = tempContent();
  const flaky = (async (url: string) => (url.includes('categorymembers') ? new Response('{"query":{"categorymembers":[{"title":"Avery Fixturedale","ns":0}]}}') : new Response('nope', { status: 404 }))) as unknown as typeof fetch;
  const logs: string[] = [];
  const r = await scrape({ today: '2027-01-09', fetchImpl: flaky, contentDir: dir, log: (s) => logs.push(s) });
  assert.deepEqual(r['PEOP-0001'], ['Avery Fixturedale']);
  assert.ok(logs.some((l) => /list: failed/.test(l)));
});
