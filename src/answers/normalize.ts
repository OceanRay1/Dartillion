/**
 * One normalization pipeline, used both when building the answer index and
 * when checking player input, so the two can never disagree.
 */
const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['’‘`´ʼ]/g;
const NON_ALPHANUMERIC = /[^a-z0-9]+/g;

const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];

function ordinal(n: number): string {
  const tail = n % 100;
  const suffix = tail >= 11 && tail <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** "one" → "1", "first" → "1st". Cardinals and ordinals stay distinct. */
const NUMBER_WORDS = new Map<string, string>([
  ...ONES.map((w, i): [string, string] => [w, String(i + 1)]),
  ...ORDINALS.map((w, i): [string, string] => [w, ordinal(i + 1)]),
]);

function canonicalNumber(token: string): string {
  const word = NUMBER_WORDS.get(token);
  if (word) return word;
  const digits = /^(\d+)(?:st|nd|rd|th)$/.exec(token);
  return digits ? ordinal(Number(digits[1])) : token;
}

/** "a d" / "a.d." → "ad": runs of single letters become one token. */
function collapseInitials(tokens: string[]): string[] {
  const out: string[] = [];
  let run = '';
  for (const token of tokens) {
    if (/^[a-z]$/.test(token)) {
      run += token;
      continue;
    }
    if (run) out.push(run);
    run = '';
    out.push(token);
  }
  if (run) out.push(run);
  return out;
}

function baseText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(/&/g, ' and ')
    .replace(NON_ALPHANUMERIC, ' ')
    .trim();
}

/** Plain lowercase words, before initials are joined or numbers rewritten. */
export function wordsOf(input: string): string[] {
  return baseText(input).split(' ').filter(Boolean);
}

/**
 * Lowercase, strip accents and apostrophes, turn punctuation into spaces,
 * join spaced/dotted initials ("a.d." → "ad") and write numbers as digits
 * ("one" → "1", "first" → "1st").
 */
export function normalizeKey(input: string): string {
  const tokens = collapseInitials(wordsOf(input)).map(canonicalNumber);
  return stripLeadingThe(tokens.join(' '));
}

/**
 * The pre-number/acronym pipeline. matchInput also tries it so indexes that
 * were serialized before those rules still match; rebuild banks when convenient.
 */
export function legacyNormalizeKey(input: string): string {
  return stripLeadingThe(baseText(input));
}

/** "the hop" and "hop" are the same answer. Only "the"; "a"/"an" are too risky ("a side"). */
export function stripLeadingThe(key: string): string {
  return key.startsWith('the ') && key.length > 4 ? key.slice(4) : key;
}

/** Spacing-insensitive form: "d plan" and "dplan" match. */
export function compactKey(key: string): string {
  return key.replace(/ /g, '');
}

/** Word-order-insensitive form: "library baker" matches "baker library". */
export function sortedKey(key: string): string {
  return key.split(' ').filter(Boolean).sort().join(' ');
}

/** Four-digit years fold to two digits ("1953" = "53"). Used only by the silent loose stage. */
export function foldYears(key: string): string {
  return key.replace(/\b(?:19|20)(\d\d)\b/g, '$1');
}

const VOWEL = /[aeiouy]/;

/**
 * Cheap suffix stemmer, applied to both index and input so it only has to be
 * consistent, not linguistically right: libraries → library, skiing → ski,
 * walked → walk, players → play, skate/skating/skater → skat.
 */
export function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  let w = word;

  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (/(?:s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(?:ss|us)$/.test(w) && !(w.length > 4 && w.endsWith('is'))) w = w.slice(0, -1);

  for (const suffix of ['ing', 'ed', 'er']) {
    if (w.length <= suffix.length + 2 || !w.endsWith(suffix)) continue;
    let base = w.slice(0, -suffix.length);
    if (base.length < (suffix === 'ing' ? 3 : 4) || !VOWEL.test(base)) continue;
    if (/([^aeiouyslzf])\1$/.test(base)) base = base.slice(0, -1); // running → run
    w = base;
    break;
  }

  if (w.length > 3 && w.endsWith('e') && !/[aeiouy]e$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('ie')) w = `${w.slice(0, -2)}y`; // movie/movies → movy
  return w;
}
