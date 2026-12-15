/**
 * One normalization pipeline, used both when building the answer index and
 * when checking player input, so the two can never disagree.
 */
const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['’‘`´ʼ]/g;
const NON_ALPHANUMERIC = /[^a-z0-9]+/g;

/** Lowercase, strip accents and apostrophes, turn punctuation into spaces. */
export function normalizeKey(input: string): string {
  return stripLeadingThe(
    input
      .normalize('NFKD')
      .replace(COMBINING_MARKS, '')
      .toLowerCase()
      .replace(APOSTROPHES, '')
      .replace(/&/g, ' and ')
      .replace(NON_ALPHANUMERIC, ' ')
      .trim(),
  );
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
