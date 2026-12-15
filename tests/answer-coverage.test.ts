/**
 * Plays the checker the way people do: real answers, sloppy spellings,
 * plausible-but-wrong answers, and random keyboard noise. Every case has the
 * outcome it should get.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { compileContent } from '../src/content/compile';
import { loadContent } from '../src/content/load';
import { TIERS } from '../src/engine/tiers';
import { checkAnswer } from '../src/validate/check';

const { bank } = compileContent(loadContent(resolve(import.meta.dirname, '..', 'content')).content);
const check = (prompt: string, input: string) => checkAnswer(bank.prompts[prompt]!, input);

/** input → canonical it should be read as. */
const ACCEPT: Record<string, Record<string, string>> = {
  'PEOP-0001': {
    'leon black': 'Leon Black',
    'Dr Seuss': 'Dr. Seuss',
    'theodor geisel': 'Dr. Seuss',
    'conie britton': 'Connie Britton',
    'mr rogers': 'Fred Rogers',
    'Tim Geithner': 'Timothy Geithner',
    'timothy geithner': 'Timothy Geithner',
    'jeff immelt': 'Jeffrey R. Immelt',
    'Kyle Hendricks': 'Kyle Hendricks',
    'kyle hendrix': 'Kyle Hendricks',
    'Laura Ingraham': 'Laura Ingraham',
    'norman maclean': 'Norman Maclean',
    'rob portman': 'Rob Portman',
    'angus king': 'Angus King',
    'Edward Lorenz': 'Edward Lorenz',
    'naval ravikant': 'Naval Ravikant',
    'Mira Murati': 'Mira Murati',
    'buddy teevens': 'Buddy Teevens',
    'Robert Reich': 'Robert Reich',
    'chris miller': 'Chris Miller',
    'Budd Schulberg': 'Budd Schulberg',
    'karl barry sharpless': 'Karl Barry Sharpless',
    'Meryl Streep': 'Meryl Streep',
    'sarah wayne callies': 'Sarah Wayne Callies',
    'Josh Stein': 'Josh Stein',
  },
  'UV-0001': {
    'west leb': 'West Lebanon', 'W Leb': 'West Lebanon', 'west lebanon': 'West Lebanon', 'wrj': 'White River Junction',
    'white river jct': 'White River Junction', 'norwich vt': 'Norwich', 'Lebanon NH': 'Lebanon', 'quechee': 'Quechee', 'Etna': 'Etna',
  },
  'LIFE-0001': {
    'blitz': 'blitz', 'foco': 'FoCo', 'food court': 'FoCo', 'sophomore summer': 'sophomore summer', 'soph summer': 'sophomore summer',
    'dplan': 'D-Plan', 'the hop': 'the Hop', 'keggy': 'Keggy the Keg', 'flitz': 'flitz', 'Lodj': 'the Lodj',
    // Harvested from the glossaries the prompt already cited.
    'woccom': 'Woccom', 'Woccom': 'Woccom', 'sunsike': 'sunsike', 'winterim': 'winterim', 'bvac': 'BVAC', 'foco cookies': 'FoCo cookie',
  },
  'TRAD-0001': {
    'polar bear swim': 'Polar Bear Swim', 'polar plunge': 'Polar Bear Swim', 'snow sculpture': 'snow sculpture',
    'human dogsled': 'human dogsled race', 'dogsled': 'human dogsled race', 'sledding': 'sledding', 'skijoring': 'skijoring',
  },
  'WORD-0001': { moose: 'moose', soil: 'soil', sail: 'sail', isle: 'isle', muesli: 'muesli', 'MOUSE': 'mouse' },
};

// The new prompts, from the player simulation: everyday answers and nicknames.
Object.assign(ACCEPT, {
  'PLACE-0001': { foco: 'FoCo', collis: 'Collis Café', lous: 'Lou’s Restaurant', murphys: 'Murphy’s on the Green', novack: 'Novack Café', 'the courtyard cafe': 'Courtyard Café' },
  'ATH-0001': { hockey: 'ice hockey', crew: 'rowing', ultimate: 'ultimate frisbee', track: 'track and field', swimming: 'swimming and diving' },
  'OUT-0002': { occom: 'Occom Pond', 'the connecticut': 'Connecticut River', mascoma: 'Mascoma Lake', 'storrs pond': 'Storrs Pond' },
  'LIFE-0002': { econ: 'Economics', gov: 'Government', cs: 'Computer Science', psych: 'Psychology', neuro: 'Neuroscience', qss: 'Quantitative Social Science' },
  'OUT-0005': { 'the skiway': 'Dartmouth Skiway', killington: 'Killington', sunapee: 'Mount Sunapee' },
  'OUT-0007': { gile: 'Gile Mountain', 'mt cardigan': 'Mount Cardigan', 'the at': 'Appalachian Trail' },
  'UV-0008': { bu: 'Boston University', mit: 'MIT', uvm: 'UVM', harvard: 'Harvard' },
  'LIFE-0008': { pe: 'PE requirement', distribs: 'distributive requirements', 'swim test': 'swim test' },
  'WORD-0003': { evergreen: 'evergreen', greenhouse: 'greenhouse' },
  'WORD-0004': { snowball: 'snowball', snowflake: 'snowflake' },
});
const REJECT: Record<string, string[]> = {
  'UV-0003': ['montreal', 'nyc', 'hanover'],
  'UV-0008': ['dartmouth'],
  'ATH-0004': ['dartmouth'],
  'WORD-0003': ['green'],
  'WORD-0004': ['snow'],
  // Famous people who did not attend Dartmouth, and people scoped out.
  'PEOP-0001': ['barack obama', 'taylor swift', 'tom brady', 'mark zuckerberg', 'eleazar wheelock', 'harvard', 'dartmouth', 'john'],
  'UV-0001': ['hanover', 'boston', 'burlington', 'new york', 'concord', 'dartmouth'],
  'LIFE-0001': ['narp', 'collis', 'novack', 'yolo', 'college'],
  'TRAD-0001': ['bonfire', 'homecoming', 'green key', 'snowball fight'],
  'WORD-0001': ['koala', 'oil', 'joke', 'moosilauke', 'salmon'],
};

for (const [prompt, cases] of Object.entries(ACCEPT)) {
  test(`${prompt}: answers people type are accepted and read correctly`, () => {
    const wrong: string[] = [];
    for (const [input, canonical] of Object.entries(cases)) {
      const r = check(prompt, input);
      if (r.kind !== 'accepted' || r.canonical !== canonical) wrong.push(`"${input}" → ${r.kind === 'accepted' ? r.canonical : r.kind} (want ${canonical})`);
    }
    assert.deepEqual(wrong, []);
  });
}

for (const [prompt, inputs] of Object.entries(REJECT)) {
  test(`${prompt}: wrong answers are rejected`, () => {
    const accepted = inputs.filter((i) => check(prompt, i).kind === 'accepted');
    assert.deepEqual(accepted, []);
  });
}

test('the new ladder: Trippee, UGA, Croo above it, Lone Pine at the top', () => {
  assert.deepEqual(['prospie', 'tour_guide', 'trippee', 'uga', 'croo', 'lone_pine'].map((t) => [TIERS[t as keyof typeof TIERS].label, TIERS[t as keyof typeof TIERS].points]),
    [['Prospie', 10], ['Tour Guide', 15], ['Trippee', 30], ['UGA', 60], ['Croo', 85], ['Lone Pine', 100]]);
  const tier = (p: string, i: string) => { const r = check(p, i); return r.kind === 'accepted' ? r.tier : r.kind; };
  assert.equal(tier('PEOP-0001', 'dr seuss'), 'prospie', 'famous and campus-famous');
  assert.equal(tier('PEOP-0001', 'kyle hendricks'), 'uga', 'modern alum from the list');
  assert.equal(tier('PEOP-0001', 'george bissell'), 'croo', '19th-century deep cut');
  assert.equal(tier('PEOP-0001', 'fred harris'), 'lone_pine');
  assert.equal(tier('UV-0001', 'pompanoosuc'), 'croo');
});

test('random keyboard noise almost never scores, even with 800+ names in the bank', () => {
  let seed = 4802;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const noise = Array.from({ length: 3000 }, () => {
    const len = 4 + Math.floor(rand() * 11);
    let s = '';
    for (let i = 0; i < len; i++) s += rand() < 0.15 && i > 2 ? ' ' : letters[Math.floor(rand() * 26)];
    return s;
  });
  for (const prompt of ['PEOP-0001', 'UV-0001', 'LIFE-0001', 'TRAD-0001']) {
    const hits = noise.filter((n) => check(prompt, n).kind === 'accepted');
    assert.ok(hits.length / noise.length < 0.005, `${prompt}: ${hits.length} of ${noise.length} random strings accepted (${hits.slice(0, 5).join(', ')})`);
  }
});

test('the people prompt now covers the alumni list, not just a handful', () => {
  assert.ok(Object.keys(bank.prompts['PEOP-0001']!.answers).length > 750);
});
