/**
 * Automatic must-miss inputs. A player who types a word straight from the
 * question ("Dartmouth", "group", "a cappella group") shouldn't score by
 * accident because the matcher found a partial match ("Dartmouth" → Dartmouth
 * Aires by its first word). These traps come from the prompt's own text and
 * scope; if one only partly matches an answer, the game rejects it, and lint
 * reports it so the author knows.
 *
 * A trap that *is* an answer's name (an exact, spacing or word-order match)
 * is left alone: then it's a real answer, not an accident.
 */
import { matchInput, type MatchIndex, type MatchStage } from '../answers/matcher';
import { compactKey, normalizeKey } from '../answers/normalize';
import type { Prompt } from './schema';

/** Words too small or too generic to be typed as a guess. */
const FILLER = new Set(['name', 'a', 'an', 'the', 'of', 'at', 'in', 'on', 'or', 'and', 'to', 'for', 'by', 'with', 'from', 'any', 'one', 'some', 'that', 'who', 'which', 'what', 'where', 'is', 'are', 'was', 'be', 'its', 'it', 'this', 'not', 'no', 'also', 'both', 'count', 'counts', 'past', 'present', 'or', 'more', 'so', 'than']);

/** Matches that mean "this is the answer's own name", not an accident. */
const OWN_NAME: ReadonlySet<MatchStage> = new Set<MatchStage>(['exact', 'compact', 'sorted', 'loose']);

/** Candidate guesses taken from the question: each content word, and the whole topic phrase. */
export function trapInputs(prompt: Pick<Prompt, 'text' | 'scope'>): string[] {
  const words = normalizeKey(prompt.text).split(' ').filter(Boolean);
  const content = words.filter((w) => w.length >= 3 && !FILLER.has(w) && !/^\d+$/.test(w));
  const topic = normalizeKey(prompt.text.replace(/^\s*name\s+(?:(?:an|a|the|some|any)\b\s*)?/i, '')).trim();
  const out = new Set<string>(content);
  if (topic && topic.split(' ').length <= 6) out.add(topic);
  // The same phrase without "Dartmouth": "a cappella group".
  const bare = topic.replace(/\bdartmouth\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (bare && bare !== topic && bare.split(' ').length <= 6) out.add(bare);
  return [...out];
}

export interface Trap {
  input: string;
  answerId: string;
  stage: MatchStage;
}

/** Inputs from the question that would match an answer only partly. */
export function promptTraps(prompt: Pick<Prompt, 'text' | 'scope' | 'shape'>, index: MatchIndex): Trap[] {
  if (prompt.shape === 'wordplay') return [];
  const traps: Trap[] = [];
  for (const input of trapInputs(prompt)) {
    const r = matchInput(index, input);
    if (r.kind === 'match' && !OWN_NAME.has(r.stage)) traps.push({ input, answerId: r.answerId, stage: r.stage });
  }
  return traps;
}

/** Keys the game rejects outright: the prompt's notAnswers plus its traps. */
export function rejectKeys(prompt: Pick<Prompt, 'text' | 'scope' | 'shape' | 'notAnswers'>, index: MatchIndex): string[] {
  const keys = [...prompt.notAnswers, ...promptTraps(prompt, index).map((t) => t.input)].map((s) => compactKey(normalizeKey(s))).filter(Boolean);
  return [...new Set(keys)].sort();
}

/** Same key the game uses to check a guess against `rejects`. */
export const rejectKeyOf = (input: string) => compactKey(normalizeKey(input));
