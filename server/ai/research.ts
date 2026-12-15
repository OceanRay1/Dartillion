/**
 * Nightly research with web search: confirm answers the live judge accepted,
 * and draft brand-new prompts with sourced answer sets. Outputs are plain
 * data; the daily script turns them into YAML and the content linter decides
 * what survives.
 */
import { SIGNALS, SIGNAL_IDS, type SignalId } from '../../src/rarity/rubric';
import { extractJson, type Llm } from './llm';

export interface Found {
  url: string;
  title: string;
  publisher: string;
}

export interface Verification {
  confirmed: boolean;
  source: Found | null;
  note: string;
}

const isFound = (v: unknown): v is Found =>
  !!v && typeof v === 'object' && typeof (v as Found).url === 'string' && /^https?:\/\//.test((v as Found).url) &&
  typeof (v as Found).title === 'string';

export async function verifyAnswer(
  llm: Llm,
  q: { prompt: string; scope?: string; answer: string },
  opts: { model: string; timeoutMs: number },
): Promise<Verification> {
  const system = [
    'You fact-check answers for a Dartmouth College trivia game.',
    'Use web search. Confirm the answer is a true member of the category only if you find a reliable page that supports it; prefer dartmouth.edu, The Dartmouth (thedartmouth.com), government sites, then reputable publications.',
    'Reply with only JSON: {"confirmed": boolean, "source": {"url": string, "title": string, "publisher": string} or null, "note": one short sentence}.',
    'The source must be a page you actually found in search results. Never invent a URL.',
  ].join('\n');
  const raw = await llm.complete({
    model: opts.model,
    system,
    user: JSON.stringify({ category: q.prompt, scope: q.scope ?? '', answer: q.answer }),
    maxTokens: 800,
    webSearch: true,
    timeoutMs: opts.timeoutMs,
  });
  const data = extractJson(raw) as Partial<{ confirmed: unknown; source: unknown; note: unknown }>;
  const source = isFound(data.source) ? { url: data.source.url, title: data.source.title.slice(0, 160), publisher: String(data.source.publisher ?? '').slice(0, 80) || new URL(data.source.url).hostname } : null;
  return { confirmed: data.confirmed === true && source !== null, source, note: typeof data.note === 'string' ? data.note.slice(0, 200) : '' };
}

export interface DraftAnswer {
  canonical: string;
  aliases: string[];
  signals: SignalId[];
  source: Found;
  note?: string;
}

export interface DraftPrompt {
  text: string;
  scope: string;
  answers: DraftAnswer[];
  lonePine: string;
  fact: { text: string; source: Found };
}

export async function draftPrompt(
  llm: Llm,
  q: { family: string; idea: string; avoid: string[] },
  opts: { model: string; timeoutMs: number },
): Promise<DraftPrompt> {
  const signals = SIGNAL_IDS.filter((s) => s !== 'dictionary').map((s) => `${s} (${SIGNALS[s].weight}): ${SIGNALS[s].description}`).join('\n');
  const system = [
    'You research categories for Dartillion, a daily Dartmouth College game where players name one member of an open category and rarer valid answers score more.',
    'Use web search to build a large, factual answer set. Every answer must be supported by a page you found; give that page as its source. Never invent URLs or facts.',
    'Write the prompt as "Name a/an ..." with a one-sentence scope note that settles edge cases. Aim for 40 or more answers, at least 30, mixing very common answers with genuinely obscure ones.',
    'For each answer choose rarity signals (how likely a typical Dartmouth student is to think of it):',
    signals,
    'Pick one "lonePine": an obscure but findable answer with a surprising, sourced one-sentence fact.',
    'Reply with only JSON: {"text": string, "scope": string, "answers": [{"canonical": string, "aliases": [string], "signals": [string], "source": {"url": string, "title": string, "publisher": string}, "note": string}], "lonePine": string (one canonical), "fact": {"text": string, "source": {"url","title","publisher"}}}.',
  ].join('\n\n');
  const raw = await llm.complete({
    model: opts.model,
    system,
    user: JSON.stringify({ family: q.family, idea: q.idea, already_used_prompts: q.avoid }),
    maxTokens: 8000,
    webSearch: true,
    timeoutMs: opts.timeoutMs,
  });
  const d = extractJson(raw) as Partial<DraftPrompt>;
  const answers = (Array.isArray(d.answers) ? d.answers : [])
    .filter((a): a is DraftAnswer => !!a && typeof a.canonical === 'string' && isFound(a.source))
    .map((a) => ({
      canonical: a.canonical.trim().slice(0, 80),
      aliases: (Array.isArray(a.aliases) ? a.aliases : []).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 80)).slice(0, 6),
      signals: (Array.isArray(a.signals) ? a.signals : []).filter((s): s is SignalId => (SIGNAL_IDS as string[]).includes(s as string) && s !== 'dictionary'),
      source: a.source,
      ...(typeof a.note === 'string' ? { note: a.note.slice(0, 200) } : {}),
    }));
  if (typeof d.text !== 'string' || !d.fact || !isFound(d.fact.source) || typeof d.fact.text !== 'string') {
    throw new Error('Draft prompt is missing text or a sourced fact.');
  }
  return {
    text: d.text.slice(0, 120),
    scope: typeof d.scope === 'string' ? d.scope.slice(0, 200) : '',
    answers,
    lonePine: typeof d.lonePine === 'string' ? d.lonePine : '',
    fact: { text: d.fact.text.slice(0, 220), source: d.fact.source },
  };
}
