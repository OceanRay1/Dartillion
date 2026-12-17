/**
 * The names each answer is matched by: its canonical name, its own aliases,
 * and campus-wide nicknames from content/aliases.yaml ("FoCo" for Class of
 * 1953 Commons). Compile, lint and the scraper all build their matcher index
 * from this one function, so what lint checks is what players get.
 *
 * A registry name is added to an answer only when it is safe in that prompt:
 *   - the answer itself is named in the group (by any of its names)
 *   - the answer isn't exactOnly, and the prompt isn't a word puzzle
 *   - the group is for this prompt's family (if it says)
 *   - no other answer is already called that, and only one answer claims it
 *   - it isn't one of the prompt's notAnswers
 * Keys are compared the way the matcher's exact, compact and sorted stages
 * compare them, so a nickname can never create an alias collision.
 */
import type { MatchableAnswer } from '../answers/matcher';
import { compactKey, normalizeKey, sortedKey } from '../answers/normalize';
import type { AliasGroup, Prompt } from './schema';

const keysOf = (name: string): string[] => {
  const k = normalizeKey(name);
  return k ? [k, `c:${compactKey(k)}`, `s:${sortedKey(k)}`] : [];
};

export interface RegistryAdditions {
  /** answer id → nicknames added from the registry */
  added: Map<string, string[]>;
  /** nicknames left out, and why (for lint and reports) */
  skipped: Array<{ answerId: string; name: string; reason: 'other-answer' | 'contested' | 'not-answer' }>;
}

type PromptLike = Pick<Prompt, 'answers' | 'notAnswers' | 'family' | 'shape' | 'fuzzy'> & Partial<Pick<Prompt, 'text' | 'scope' | 'campusAliases'>>;

/**
 * Prompts about names themselves, where one thing's other name is not the
 * same answer: "Name a former name of…" (the current name doesn't count),
 * "the person a hall is named after" (not the hall), acronyms, nicknames.
 */
const ABOUT_NAMES = /\b(former|formerly|old names?|used to be (called|named)|renamed|named (after|for)|acronyms?|abbreviations?|initialisms?|nicknames?|stands? for|spell(ed|ing)?|letters?)\b/i;

export function aboutNames(prompt: Partial<Pick<Prompt, 'text' | 'scope'>>): boolean {
  return ABOUT_NAMES.test(`${prompt.text ?? ''} ${prompt.scope ?? ''}`);
}

/** Whether this prompt takes campus-wide nicknames: the explicit field, else on unless it's about names. */
export function usesCampusAliases(prompt: PromptLike): boolean {
  if (prompt.campusAliases !== undefined) return prompt.campusAliases;
  if (prompt.shape === 'wordplay' || prompt.fuzzy === false) return false;
  return !aboutNames(prompt);
}

export function registryAliases(prompt: PromptLike, groups: readonly AliasGroup[]): RegistryAdditions {
  const added = new Map<string, string[]>();
  const skipped: RegistryAdditions['skipped'] = [];
  if (!groups.length || !usesCampusAliases(prompt)) return { added, skipped };

  // Who already owns each key.
  const owner = new Map<string, string>();
  for (const a of prompt.answers) for (const n of [a.canonical, ...a.aliases]) for (const k of keysOf(n)) if (!owner.has(k)) owner.set(k, a.id);
  const forbidden = new Set(prompt.notAnswers.flatMap(keysOf));

  // Every (answer, nickname) the registry offers, before checking clashes.
  const offers: Array<{ answerId: string; name: string; keys: string[] }> = [];
  for (const g of groups) {
    if (g.families && !g.families.includes(prompt.family)) continue;
    const groupKeys = new Set(g.names.map((n) => normalizeKey(n)).filter(Boolean));
    for (const a of prompt.answers) {
      if (a.exactOnly) continue;
      const own = [a.canonical, ...a.aliases].map((n) => normalizeKey(n));
      if (!own.some((k) => groupKeys.has(k))) continue;
      const ownSet = new Set(own);
      for (const name of g.names) {
        if (ownSet.has(normalizeKey(name))) continue;
        offers.push({ answerId: a.id, name, keys: keysOf(name) });
      }
    }
  }
  const claimants = new Map<string, Set<string>>();
  for (const o of offers) for (const k of o.keys) (claimants.get(k) ?? claimants.set(k, new Set()).get(k)!).add(o.answerId);

  for (const o of offers) {
    if (!o.keys.length) continue;
    if (o.keys.some((k) => forbidden.has(k))) skipped.push({ answerId: o.answerId, name: o.name, reason: 'not-answer' });
    else if (o.keys.some((k) => owner.has(k) && owner.get(k) !== o.answerId)) skipped.push({ answerId: o.answerId, name: o.name, reason: 'other-answer' });
    else if (o.keys.some((k) => claimants.get(k)!.size > 1)) skipped.push({ answerId: o.answerId, name: o.name, reason: 'contested' });
    else {
      const list = added.get(o.answerId) ?? [];
      if (!list.some((n) => normalizeKey(n) === normalizeKey(o.name))) list.push(o.name);
      added.set(o.answerId, list);
    }
  }
  return { added, skipped };
}

/** What the matcher indexes for a prompt: own names plus safe registry nicknames. */
export function matchableAnswers(prompt: PromptLike, groups: readonly AliasGroup[] = []): MatchableAnswer[] {
  const { added } = registryAliases(prompt, groups);
  return prompt.answers.map((a) => ({ id: a.id, names: [a.canonical, ...a.aliases, ...(added.get(a.id) ?? [])], exactOnly: a.exactOnly }));
}
