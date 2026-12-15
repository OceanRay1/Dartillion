/**
 * Builds a JSON-serializable index per prompt at content-build time and
 * matches player input against it at request time.
 */
import { osaDistance, fuzzyLimit } from './distance';
import { compactKey, normalizeKey, sortedKey } from './normalize';

export interface MatchableAnswer {
  id: string;
  /** Canonical name first, then aliases. */
  names: readonly string[];
  /** Exact and spacing/word-order matches only; no typo tolerance. */
  exactOnly?: boolean;
}

export interface MatchIndex {
  fuzzy: boolean;
  exact: Record<string, string[]>;
  compact: Record<string, string[]>;
  sorted: Record<string, string[]>;
  /** [compact key, answer id], only for answers that allow typo tolerance. */
  fuzzyKeys: Array<[string, string]>;
}

export type MatchStage = 'exact' | 'compact' | 'sorted' | 'fuzzy';

export type MatchResult =
  | { kind: 'match'; answerId: string; stage: MatchStage; distance: number }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'miss' }
  | { kind: 'empty' };

export interface IndexCollision {
  stage: 'exact' | 'compact' | 'sorted';
  key: string;
  answerIds: string[];
}

function addKey(map: Record<string, string[]>, key: string, id: string): void {
  if (!key) return;
  const list = (map[key] ??= []);
  if (!list.includes(id)) list.push(id);
}

export function buildIndex(
  answers: readonly MatchableAnswer[],
  options: { fuzzy?: boolean } = {},
): { index: MatchIndex; collisions: IndexCollision[] } {
  const index: MatchIndex = {
    fuzzy: options.fuzzy ?? true,
    exact: Object.create(null),
    compact: Object.create(null),
    sorted: Object.create(null),
    fuzzyKeys: [],
  };
  const seenFuzzy = new Set<string>();

  for (const answer of answers) {
    for (const name of answer.names) {
      const key = normalizeKey(name);
      if (!key) continue;
      const compact = compactKey(key);
      addKey(index.exact, key, answer.id);
      addKey(index.compact, compact, answer.id);
      addKey(index.sorted, sortedKey(key), answer.id);
      if (index.fuzzy && !answer.exactOnly && fuzzyLimit(compact.length) > 0) {
        const tag = `${compact}\u0000${answer.id}`;
        if (!seenFuzzy.has(tag)) {
          seenFuzzy.add(tag);
          index.fuzzyKeys.push([compact, answer.id]);
        }
      }
    }
  }

  const collisions: IndexCollision[] = [];
  for (const stage of ['exact', 'compact', 'sorted'] as const) {
    for (const [key, ids] of Object.entries(index[stage])) {
      if (ids.length > 1) collisions.push({ stage, key, answerIds: [...ids] });
    }
  }
  return { index, collisions };
}

function lookup(map: Record<string, string[]>, key: string): string[] | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export function matchInput(index: MatchIndex, input: string): MatchResult {
  const key = normalizeKey(input);
  if (!key) return { kind: 'empty' };
  const compact = compactKey(key);

  const stages: Array<[MatchStage, Record<string, string[]>, string]> = [
    ['exact', index.exact, key],
    ['compact', index.compact, compact],
    ['sorted', index.sorted, sortedKey(key)],
  ];
  for (const [stage, map, probe] of stages) {
    const ids = lookup(map, probe);
    if (!ids || ids.length === 0) continue;
    if (ids.length === 1) return { kind: 'match', answerId: ids[0]!, stage, distance: 0 };
    return { kind: 'ambiguous', candidates: [...ids] };
  }

  if (!index.fuzzy) return { kind: 'miss' };
  const limit = fuzzyLimit(compact.length);
  if (limit === 0) return { kind: 'miss' };

  let best = limit + 1;
  let candidates = new Set<string>();
  for (const [candidateKey, id] of index.fuzzyKeys) {
    if (Math.abs(candidateKey.length - compact.length) > limit) continue;
    // A different first letter usually means a different word ("w lebanon" isn't "lebanon").
    if (candidateKey[0] !== compact[0]) continue;
    const d = osaDistance(compact, candidateKey, limit);
    if (d > limit) continue;
    if (d < best) {
      best = d;
      candidates = new Set([id]);
    } else if (d === best) {
      candidates.add(id);
    }
  }
  if (candidates.size === 1) {
    return { kind: 'match', answerId: [...candidates][0]!, stage: 'fuzzy', distance: best };
  }
  if (candidates.size > 1) return { kind: 'ambiguous', candidates: [...candidates].sort() };
  return { kind: 'miss' };
}

/** Pairs of answers whose keys sit within typo distance of each other. */
export function findNearNeighbors(index: MatchIndex): Array<{ a: string; b: string; keyA: string; keyB: string; distance: number }> {
  const out: Array<{ a: string; b: string; keyA: string; keyB: string; distance: number }> = [];
  const seen = new Set<string>();
  const keys = index.fuzzyKeys;
  for (let i = 0; i < keys.length; i++) {
    const [ka, ia] = keys[i]!;
    for (let j = i + 1; j < keys.length; j++) {
      const [kb, ib] = keys[j]!;
      if (ia === ib || ka[0] !== kb[0]) continue;
      const limit = fuzzyLimit(Math.min(ka.length, kb.length));
      if (limit === 0) continue;
      const d = osaDistance(ka, kb, limit);
      if (d > limit) continue;
      const pair = [ia, ib].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push({ a: ia, b: ib, keyA: ka, keyB: kb, distance: d });
    }
  }
  return out;
}
