/** Can `word` be spelled using each letter of `pool` at most as often as it appears? */
export function fitsLetters(word: string, pool: string): boolean {
  const counts = new Map<string, number>();
  for (const ch of pool) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  for (const ch of word) {
    const left = counts.get(ch) ?? 0;
    if (left === 0) return false;
    counts.set(ch, left - 1);
  }
  return true;
}
