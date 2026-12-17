/**
 * Content rules. Errors fail the build; warnings are shown and allowed.
 * Rules tighten as a prompt's status moves draft → sourced → verified.
 */
import { buildIndex, findNearNeighbors, matchInput } from '../answers/matcher';
import { matchableAnswers } from './aliases';
import { promptTraps } from './negatives';
import { normalizeKey } from '../answers/normalize';
import { GAME_CONFIG, type GameConfig } from '../engine/config';
import { estimateTier, ladderDistance, resolveTier } from '../rarity/rubric';
import { addDays, daysBetween, isDateKey } from '../schedule/dateKey';
import { FAMILY_PREFIX, checkComposition, type PromptMeta } from '../schedule/select';
import type { Issue } from './issues';
import { fitsLetters } from './letters';
import type { ContentBundle, Prompt } from './schema';

export interface LintOptions {
  config?: GameConfig;
  /** Production builds require every scheduled prompt to be at least `minStatus` (default verified). */
  production?: boolean;
  minStatus?: 'verified' | 'sourced' | 'draft';
}

const STRONG = new Set(['primary', 'student_press', 'secondary', 'internal']);

/** The source id of seed (starter-list) answers; the populate script writes it, lint reads it. */
export const STARTER_SOURCE = 'dartillion-starter';

export function lintContent(content: ContentBundle, options: LintOptions = {}): Issue[] {
  const config = options.config ?? GAME_CONFIG;
  const issues: Issue[] = [];
  const seenIds = new Map<string, string>();

  for (const { file, prompt } of content.prompts) {
    if (seenIds.has(prompt.id)) {
      issues.push({ level: 'error', code: 'duplicate-prompt', file, promptId: prompt.id, message: `Also defined in ${seenIds.get(prompt.id)}.` });
    }
    seenIds.set(prompt.id, file);
    issues.push(...lintPrompt(prompt, file, content, config));
  }

  issues.push(...lintSchedule(content, config, options.production ?? false, options.minStatus ?? 'verified'));
  issues.push(...lintLibrary(content));
  return issues;
}

/** Library entries cite real sources; prompts only use entries that exist. */
export function lintLibrary(content: ContentBundle): Issue[] {
  const issues: Issue[] = [];
  const library = content.library ?? {};
  const file = 'content/harvest-library.yaml';
  for (const [id, entry] of Object.entries(library)) {
    const src = entry.source ?? id;
    if (!content.sources[src]) issues.push({ level: 'error', code: 'library-source', file, message: `${id} cites "${src}", which isn't in sources.yaml.` });
    if (!entry.kind) issues.push({ level: 'error', code: 'library-kind', file, message: `${id} needs a kind.` });
  }
  for (const { file: pf, prompt } of content.prompts) {
    for (const h of prompt.harvest) {
      if ('use' in h && h.use && !library[h.use]) {
        issues.push({ level: 'error', code: 'harvest-unknown', file: pf, promptId: prompt.id, message: `harvest uses "${h.use}", which isn't in content/harvest-library.yaml.` });
      }
    }
  }
  return issues;
}

function lintPrompt(prompt: Prompt, file: string, content: ContentBundle, config: GameConfig): Issue[] {
  const issues: Issue[] = [];
  const at = (level: Issue['level'], code: string, message: string, answerId?: string) =>
    issues.push({ level, code, file, promptId: prompt.id, ...(answerId ? { answerId } : {}), message });
  const strict = prompt.status === 'sourced' || prompt.status === 'verified';
  const gate = (code: string, message: string, answerId?: string) => at(strict ? 'error' : 'warn', code, message, answerId);

  if (prompt.status === 'retired') return issues;

  const prefix = FAMILY_PREFIX[prompt.family];
  if (!prompt.id.startsWith(`${prefix}-`)) at('error', 'id-prefix', `Family "${prompt.family}" prompts start with ${prefix}-.`);
  if (file && !file.endsWith(`${prompt.id}.yaml`)) at('warn', 'file-name', `File name should be ${prompt.id}.yaml.`);

  // Answers: ids, sources, rationale, overrides.
  const answerIds = new Set<string>();
  for (const a of prompt.answers) {
    if (answerIds.has(a.id)) at('error', 'duplicate-answer', 'Answer id used twice.', a.id);
    answerIds.add(a.id);

    for (const s of [...a.sources, ...(a.fact?.sources ?? [])]) {
      if (!content.sources[s]) at('error', 'unknown-source', `Source "${s}" is not in sources.yaml.`, a.id);
    }
    const strong = a.sources.some((s) => STRONG.has(content.sources[s]?.reliability ?? ''));
    if (a.verification === 'verified' && !strong) {
      at('error', 'weak-source', 'Marked verified but has no primary, student-press or secondary source.', a.id);
    }
    if (a.sources.length === 0) gate('no-source', 'Every answer needs at least one source before a prompt is sourced.', a.id);
    if (a.verification === 'disputed') gate('disputed', 'Disputed answers block sourced and verified status.', a.id);
    if (prompt.status === 'verified' && a.verification !== 'verified') at('error', 'unverified', 'Verified prompts may only contain verified answers.', a.id);

    if (a.override) {
      const estimate = estimateTier(a.signals).tier;
      if (a.override.tier === 'tour_guide' || estimate === 'tour_guide') {
        at('error', 'override-tour-guide', 'Tour Guide comes only from the fun_fact signal, never from an override.', a.id);
      } else if (ladderDistance(estimate, a.override.tier) > 1) {
        at('error', 'override-distance', `Override moves ${estimate} → ${a.override.tier}; overrides may move one rung.`, a.id);
      } else if (estimate === a.override.tier) {
        at('warn', 'override-noop', 'Override matches the rubric; remove it.', a.id);
      }
    }

    if (prompt.letters) {
      for (const name of [a.canonical, ...a.aliases]) {
        const word = normalizeKey(name).replace(/ /g, '');
        if (!fitsLetters(word, prompt.letters)) at('error', 'letters', `"${name}" can't be spelled from ${prompt.letters.toUpperCase()}.`, a.id);
        if (prompt.minLength && word.length < prompt.minLength) at('error', 'min-length', `"${name}" is shorter than ${prompt.minLength} letters.`, a.id);
      }
    }
  }

  // The short hint under the prompt, and answer-specific reveal lines.
  if (!prompt.hint) at('warn', 'hint-missing', 'No hint: the prompt screen will show the full scope instead. Add a hint of eight words or fewer.');
  else if (prompt.hint.trim().split(/\s+/).length > 8) at('warn', 'hint-long', `Hint is ${prompt.hint.trim().split(/\s+/).length} words; keep it to eight or fewer.`);
  const roastTargets = new Set(prompt.answers.map((a) => a.id));
  for (const id of Object.keys(prompt.roasts ?? {})) {
    if (!roastTargets.has(id)) at('error', 'roast-unknown', `Roast for "${id}", which is not an answer.`);
  }

  // Lone Pine.
  const lone = prompt.answers.find((a) => a.id === prompt.lonePine);
  if (!lone) {
    at('error', 'lone-pine-missing', `Lone Pine "${prompt.lonePine}" is not an answer.`);
  } else {
    const estimate = estimateTier(lone.signals).tier;
    if (estimate !== 'uga' && estimate !== 'croo') gate('lone-pine-tier', `Lone Pine must estimate as UGA or Croo, not ${estimate}.`, lone.id);
    if (!lone.fact) gate('lone-pine-fact', 'Lone Pine needs a sourced fact for the reveal.', lone.id);
    // The populate placeholder ("X is listed in Y") isn't a fact anyone learns from.
    if (lone.fact && /\bis listed in\b/.test(lone.fact.text)) {
      at('warn', 'lone-pine-fact-placeholder', 'Lone Pine fact is the "is listed in" placeholder. Populate replaces it from Wikipedia when it can; otherwise write lonePineFact.', lone.id);
    }
    if (!lone.featurable) at('error', 'lone-pine-featurable', 'Lone Pine must be featurable.', lone.id);
    if (lone.verification !== 'verified') gate('lone-pine-unverified', 'Lone Pine must be verified.', lone.id);
    if (lone.fact && strict) {
      const factStrong = lone.fact.sources.some((s) => STRONG.has(content.sources[s]?.reliability ?? ''));
      if (!factStrong) at('error', 'lone-pine-fact-source', 'Lone Pine fact needs a non-tertiary source.', lone.id);
    }
  }

  // Seed answers nothing else backs up: no harvested source lists them (or a nickname of them),
  // so a typo or an invented name would sit in the bank looking just like a real answer.
  // One warning per prompt, naming the first few; confirm them and cite a source, or remove them.
  const seeded = prompt.answers.filter((a) => a.sources.includes(STARTER_SOURCE));
  const unbacked = seeded.filter((a) => a.sources.every((s) => s === STARTER_SOURCE) && a.verification !== 'verified');
  // A curated prompt (curated: true, or no harvest sources at all) is a seed list by design:
  // there is nothing else to back it up, so it isn't a problem to report.
  const seedOnlyByDesign = prompt.curated === true || prompt.harvest.length === 0;
  if (unbacked.length && !seedOnlyByDesign) {
    const names = unbacked.slice(0, 6).map((a) => a.canonical).join(', ');
    const more = unbacked.length > 6 ? ` and ${unbacked.length - 6} more` : '';
    at('warn', 'seed-unbacked', `${unbacked.length} of ${seeded.length} seed answers aren't backed by any other source: ${names}${more}. If this list is hand-checked and has no source to find, add "curated: true".`);
  }

  // Pool size and distribution.
  const count = prompt.answers.length;
  if (count < config.minPoolSize) gate('pool-size', `${count} answers; schedulable prompts need ${config.minPoolSize}.`);

  const tiers = prompt.answers.map((a) =>
    resolveTier({ signals: a.signals, override: a.override, isLonePine: a.id === prompt.lonePine }).final,
  );
  const tally = (t: string) => tiers.filter((x) => x === t).length;
  const deep = tally('uga') + tally('croo');
  const distLevel = prompt.status === 'verified' ? 'error' : 'warn';
  if (tally('prospie') < 1) at(distLevel, 'no-floor', 'Needs at least one Prospie answer so everyone has a way in.');
  if (tally('trippee') < 2) at(distLevel, 'thin-middle', 'Needs at least two Trippee answers.');
  if (deep < 3) at(distLevel, 'thin-deep', 'Needs at least three UGA or Croo answers besides the Lone Pine.');
  if (prompt.status === 'verified' && prompt.reviewers.length === 0) at('error', 'no-reviewer', 'Verified prompts need a named reviewer.');

  // Matching: collisions, near neighbors, must-miss and must-match tests.
  const { index, collisions } = buildIndex(matchableAnswers(prompt, content.aliases ?? []), { fuzzy: prompt.fuzzy });
  for (const c of collisions) {
    at('error', 'alias-collision', `Answers ${c.answerIds.join(' and ')} share the ${c.stage} key "${c.key}".`);
  }
  for (const n of findNearNeighbors(index)) {
    at('warn', 'near-neighbors', `"${n.keyA}" (${n.a}) and "${n.keyB}" (${n.b}) are ${n.distance} edit apart; typos between them return "be more specific."`);
  }
  // Words from the question that would match an answer by accident. The game rejects these
  // automatically; reported so the author sees what a lazy guess would have hit.
  for (const t of promptTraps(prompt, index)) {
    at('warn', 'prompt-word-match', `"${t.input}" (from the question) would match ${t.answerId} by ${t.stage}; the game rejects it. Add it to notAnswers to make that explicit.`, t.answerId);
  }
  for (const input of prompt.notAnswers) {
    const r = matchInput(index, input);
    if (r.kind === 'match' || r.kind === 'ambiguous') {
      at('error', 'not-answer-matched', `"${input}" must miss but matched ${r.kind === 'match' ? r.answerId : r.candidates.join(', ')}.`);
    }
  }
  for (const [input, expected] of Object.entries(prompt.typoTests)) {
    if (!answerIds.has(expected)) {
      at('error', 'typo-test-target', `Typo test "${input}" expects unknown answer ${expected}.`);
      continue;
    }
    const r = matchInput(index, input);
    if (r.kind !== 'match' || r.answerId !== expected) {
      const got = r.kind === 'match' ? r.answerId : r.kind;
      at('error', 'typo-test-failed', `"${input}" should match ${expected} but got ${got}.`);
    }
  }

  return issues;
}

function lintSchedule(content: ContentBundle, config: GameConfig, production: boolean, minStatus: 'verified' | 'sourced' | 'draft'): Issue[] {
  const issues: Issue[] = [];
  const file = 'content/schedule.yaml';
  const metas = new Map<string, PromptMeta>(content.prompts.map(({ prompt }) => [prompt.id, prompt]));
  const lastSeen = new Map<string, string>();
  const dates = new Set<string>();
  const days = [...content.schedule.days].sort((a, b) => (a.date < b.date ? -1 : 1));

  if (!isDateKey(content.schedule.launch)) issues.push({ level: 'error', code: 'launch', file, message: `Launch "${content.schedule.launch}" is not a real date.` });

  for (const day of days) {
    if (!isDateKey(day.date)) {
      issues.push({ level: 'error', code: 'date', file, message: `"${day.date}" is not a real date.` });
      continue;
    }
    if (dates.has(day.date)) issues.push({ level: 'error', code: 'duplicate-date', file, message: `${day.date} is scheduled twice.` });
    dates.add(day.date);
    if (daysBetween(content.schedule.launch, day.date) < 0) {
      issues.push({ level: 'warn', code: 'before-launch', file, message: `${day.date} is before launch (${content.schedule.launch}).` });
    }

    for (const ci of checkComposition(day.prompts, metas, config.promptsPerDay)) {
      issues.push({ level: ci.level, code: `day-${ci.code}`, file, message: `${day.date}: ${ci.message}` });
    }
    for (const id of day.prompts) {
      const meta = metas.get(id);
      if (meta && meta.status !== 'verified') {
        const allowed = (minStatus === 'sourced' && meta.status === 'sourced') || minStatus === 'draft';
        issues.push({
          level: production && !allowed ? 'error' : 'warn',
          code: 'day-unverified',
          file,
          promptId: id,
          message: `${day.date}: ${id} is ${meta.status}; production builds only schedule verified prompts.`,
        });
      }
      const last = lastSeen.get(id);
      if (last && daysBetween(last, day.date) < config.rerunCooldownDays) {
        issues.push({
          level: 'error', code: 'rerun-too-soon', file, promptId: id,
          message: `${id} runs on ${last} and ${day.date}; earliest rerun is ${addDays(last, config.rerunCooldownDays)}.`,
        });
      }
      lastSeen.set(id, day.date);
    }
  }
  return issues;
}
