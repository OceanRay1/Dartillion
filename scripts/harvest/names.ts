/**
 * Cleaning candidate names and generating the spellings players type.
 * Generic across topics; per-prompt tweaks come from `aliasRules`.
 */
import { normalizeKey } from '../../src/answers/normalize';
import type { AliasRules, Harvest } from '../../src/content/schema';
import { personAliases } from '../scrape-dartmouth';

/** Navigation and boilerplate that show up on any web page. */
const JUNK = new Set(
  [
    'home', 'about', 'about us', 'contact', 'contact us', 'menu', 'search', 'login', 'log in', 'sign in', 'give', 'apply', 'visit', 'news',
    'events', 'more', 'read more', 'learn more', 'see more', 'see all', 'view all', 'skip to main content', 'skip to content', 'privacy',
    'privacy policy', 'accessibility', 'terms of use', 'copyright', 'see also', 'references', 'external links', 'further reading', 'notes',
    'edit', 'top', 'back to top', 'share', 'facebook', 'twitter', 'instagram', 'youtube', 'linkedin', 'email', 'print', 'directory',
    'calendar', 'map', 'maps', 'hours', 'overview', 'resources', 'faq', 'faqs', 'help', 'click here', 'here', 'next', 'previous', 'close',
    'open', 'other', 'others', 'none', 'n/a', 'yes', 'no', 'and', 'or', 'the', 'list', 'index', 'sources', 'bibliography', 'citation needed',
  ].map((s) => s.toLowerCase()),
);

/**
 * Strings that are never an answer to any prompt: site furniture, media
 * controls, headlines, contact details and markup left over from a page.
 */
const JUNK_PATTERNS: RegExp[] = [
  /@|https?:|www\.|\.(com|edu|org|net)\b/i, // emails, handles, URLs
  /^#|\bimage\b|\bphoto\b|\bvideo\b|\blogo\b|\bicon\b|\bbanner\b/i, // markup and media
  /\?$|!$/, // questions and exclamations ("Dietary Concerns?")
  /^(19|20)\d\d\b/, // starts with a year: seasons, events, headlines
  /\b(19|20)\d\d[-–/](\d\d|(19|20)\d\d)\b/, // academic years
  /^(skip|play|pause|mute|unmute|subscribe|download|watch|listen|follow|join|donate|register|sign up|buy|shop|order)\b/i,
  /\b(newsletter|cookies?|cookie policy|javascript|browser|password|log ?out|webmaster|site ?map)\b/i,
  /^(click|tap|scroll|swipe)\b|\bclick here\b|\bread (the|our|more)\b|\blearn (about|how)\b/i,
  /\b(news|stories|story|blog|feed|announcements?|press release|updates?|testimonials?|in the news)\b/i,
  /\b(hours|schedule|calendar|policies|policy|faqs?|employment|careers?|jobs|contact|directory|resources|feedback)\b/i,
  /^(my|our|your|how|why|what|meet|welcome|introducing)\s/i, // headline openers (not "A Cappella")
];

/**
 * Other names for an answer, from Wikipedia redirects or Wikidata alternative
 * labels, with the noisy ones removed:
 *   - over 50 characters, or over 8 words
 *   - a trailing "(…)" is stripped ("Aires (group)" → "Aires"); other
 *     parentheses, or anything else odd (":", "/", "#", brackets), drop it
 *   - lists, years, site furniture (the junk filter)
 *   - one or two letters, unless it's an acronym like "DOC"
 *   - the same name as the answer once case and punctuation are ignored
 * Collisions with other answers are settled by the caller, which can see them.
 */
export function cleanRedirects(canonical: string, redirects: readonly string[]): string[] {
  const own = normalizeKey(canonical);
  const seen = new Set<string>([own]);
  const out: string[] = [];
  for (const raw of redirects) {
    let s = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const stripped = /^(.*?)\s*\([^()]*\)\s*$/.exec(s);
    if (stripped) s = stripped[1]!.trim();
    if (!s || s.length > 50 || s.split(' ').length > 8) continue;
    if (/[()[\]{}<>:/#|]/.test(s) || /^list of\b|disambiguation/i.test(s)) continue;
    if (/^\d+$/.test(s) || looksLikeJunk(s)) continue;
    if (s.length < 3 && !/^[A-Z]{2}$/.test(s)) continue;
    const key = normalizeKey(s);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Menu labels that appear on nearly every Dartmouth web page. Dropped from
 * page sources, so an official page can be trusted without its menus
 * turning into answers. (A prompt that wants these, like "Name a Dartmouth
 * office", should list them in its seed.)
 */
const SITE_NAVIGATION = new Set(
  [
    'skip to content', 'skip to main content', 'menu', 'search', 'home', 'about', 'more', 'news', 'events', 'giving',
    'news media', 'contact', 'contact us', 'directory', 'apply', 'visit', 'admissions', 'outcomes', 'financial aid',
    'degree finder', 'the student experience', 'academics', 'undergraduate arts & sciences', 'departments and programs',
    'research, scholarship & creativity', 'centers & institutes', 'campus life', 'diversity & inclusion',
    'athletics & recreation', 'student groups & activities', 'residential life', 'privacy', 'accessibility', 'login',
    'log in', 'sign in', 'calendar', 'resources', 'quick links', 'back to top', 'share', 'print',
  ].map((s) => normalizeKey(s)),
);

export function isSiteNavigation(s: string): boolean {
  return SITE_NAVIGATION.has(normalizeKey(s));
}

export function looksLikeJunk(s: string): boolean {
  return JUNK_PATTERNS.some((re) => re.test(s));
}

export interface Candidate {
  name: string;
  /** Extra spellings that came with the name, like "(DOC)". */
  aliases: string[];
}

/** One raw string from a page → a clean candidate, or null if it isn't a name. */
export function cleanName(raw: string, spec: Pick<Harvest, 'splitOn' | 'maxWords' | 'keep' | 'drop' | 'exclude'>): Candidate | null {
  let s = raw
    .replace(/\[\d+\]|\[[a-z]\]|\[citation needed\]/gi, '')
    .replace(/[“”"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  for (const sep of spec.splitOn) {
    const i = s.indexOf(sep);
    if (i > 0) s = s.slice(0, i);
  }
  const aliases: string[] = [];
  // "Dartmouth Outing Club (DOC)": keep the acronym as an alias; drop other parentheticals.
  s = s.replace(/\s*\(([^)]*)\)\s*/g, (_, inner: string) => {
    if (/^[A-Z][A-Za-z0-9&.'-]{1,9}$/.test(inner.trim())) aliases.push(inner.trim());
    return ' ';
  });
  s = s.replace(/\s+/g, ' ').replace(/^[\s,;:.•·*–—-]+|[\s,;:•·*–—-]+$/g, '').replace(/\.$/, '').trim();
  if (s.length < 2 || s.length > 70) return null;
  if (!/[a-z]/i.test(s) || /^\d[\d\s,./-]*$/.test(s)) return null;
  if (s.split(' ').length > spec.maxWords) return null;
  const lower = s.toLowerCase();
  if (JUNK.has(lower) || /^(list of|lists of|category:|portal:|template:)/i.test(s)) return null;
  if (looksLikeJunk(s)) return null;
  if (spec.exclude.some((e) => e.toLowerCase() === lower)) return null;
  if (spec.keep && !new RegExp(spec.keep, 'i').test(s)) return null;
  if (spec.drop && new RegExp(spec.drop, 'i').test(s)) return null;
  return { name: s, aliases };
}

const SWAPS: Array<[RegExp, string]> = [
  [/\bMount\b/g, 'Mt'], [/\bMt\.?\s/g, 'Mount '], [/\bSaint\b/g, 'St'], [/\bSt\.\s/g, 'Saint '],
  [/\s&\s/g, ' and '], [/\sand\s/g, ' & '], [/\bCenter\b/g, 'Centre'], [/\bFort\b/g, 'Ft'],
];

function singularPlural(name: string): string[] {
  const words = name.split(' ');
  const last = words[words.length - 1]!;
  if (!/^[a-z]+$/i.test(last) || last.length < 4) return [];
  const head = words.slice(0, -1).join(' ');
  const join = (w: string) => (head ? `${head} ${w}` : w);
  if (/ies$/i.test(last)) return [join(last.replace(/ies$/i, 'y')), join(last.replace(/s$/i, ''))];
  if (/(ss|is|us|ics)$/i.test(last)) return []; // tennis, lacrosse, campus, athletics: no "tenni"
  if (/(ing|tion|ball|ey|by)$/i.test(last)) return []; // swimming, basketball, hockey, rugby: no plural
  if (/s$/i.test(last)) return [join(last.replace(/s$/i, ''))];
  if (/y$/i.test(last) && !/[aeiou]y$/i.test(last)) return [join(last.replace(/y$/i, 'ies'))];
  return [join(`${last}s`)];
}

/** Every spelling a player is likely to type for one name. */
export function expandAliases(name: string, rules: AliasRules, extra: string[] = []): string[] {
  const out = new Set<string>(extra);
  const add = (v: string) => {
    const t = v.replace(/\s+/g, ' ').trim();
    if (t.length >= 2 && t.toLowerCase() !== name.toLowerCase()) out.add(t);
  };
  const bases = [name];
  if (/^the\s/i.test(name)) bases.push(name.replace(/^the\s+/i, ''));
  for (const p of rules.stripPrefixes) if (name.toLowerCase().startsWith(p.toLowerCase()) && name.length - p.length >= 3) bases.push(name.slice(p.length));
  for (const sfx of rules.stripSuffixes) if (name.toLowerCase().endsWith(sfx.toLowerCase()) && name.length - sfx.length >= 3) bases.push(name.slice(0, -sfx.length));
  for (const b of bases) {
    add(b);
    for (const [re, rep] of SWAPS) {
      const v = b.replace(re, rep);
      if (v !== b) add(v);
    }
    for (const v of singularPlural(b)) add(v);
  }
  // "Murphy’s on the Green" → "Murphy’s"; "Lou’s Restaurant at the Inn" → "Lou’s Restaurant".
  const short = /^(.{3,}?)\s(?:on|at|by) the\s/i.exec(name);
  if (short) add(short[1]!);
  if (rules.person) personAliases(name).forEach(add);
  if (rules.acronyms) {
    const words = name.replace(/^the\s+/i, '').split(/\s+/).filter((w) => !/^(of|the|and|for|at|in|on|&)$/i.test(w));
    if (words.length >= 3) add(words.map((w) => w[0]!.toUpperCase()).join(''));
  }
  return [...out].slice(0, 12);
}
