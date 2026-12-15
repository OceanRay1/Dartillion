/**
 * Picks the day's five prompts: the curated schedule when it has the date,
 * otherwise a deterministic fallback that every server computes identically.
 */
import { GAME_CONFIG } from '../engine/config';
import { daysBetween } from './dateKey';

export const FAMILIES = ['place', 'trad', 'life', 'out', 'people', 'history', 'athletics', 'hanover', 'word'] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_PREFIX: Readonly<Record<Family, string>> = Object.freeze({
  place: 'PLACE', trad: 'TRAD', life: 'LIFE', out: 'OUT', people: 'PEOP',
  history: 'HIST', athletics: 'ATH', hanover: 'UV', word: 'WORD',
});

export const SHAPES = ['recall', 'constraint', 'wordplay', 'lateral'] as const;
export type Shape = (typeof SHAPES)[number];

export const STATUSES = ['draft', 'sourced', 'verified', 'retired'] as const;
export type PromptStatus = (typeof STATUSES)[number];

export interface PromptMeta {
  id: string;
  family: Family;
  shape: Shape;
  slots: readonly number[];
  status: PromptStatus;
}

export interface ScheduledDay {
  date: string;
  prompts: readonly string[];
}

export interface CompositionIssue {
  level: 'error' | 'warn';
  code: string;
  message: string;
}

/** Daily composition rules from the blueprint. */
export function checkComposition(
  promptIds: readonly string[],
  metas: ReadonlyMap<string, PromptMeta>,
  promptsPerDay = GAME_CONFIG.promptsPerDay,
): CompositionIssue[] {
  const issues: CompositionIssue[] = [];
  const err = (code: string, message: string) => issues.push({ level: 'error', code, message });
  if (promptIds.length !== promptsPerDay) err('count', `Needs ${promptsPerDay} prompts, has ${promptIds.length}.`);
  if (new Set(promptIds).size !== promptIds.length) err('duplicate', 'A prompt appears twice.');

  const families = new Map<Family, string>();
  let nonRecall = 0;
  promptIds.forEach((id, i) => {
    const meta = metas.get(id);
    if (!meta) {
      err('unknown', `Unknown prompt ${id}.`);
      return;
    }
    const slot = i + 1;
    if (!meta.slots.includes(slot)) err('slot', `${id} is in slot ${slot} but fits slots ${meta.slots.join(', ')}.`);
    const clash = families.get(meta.family);
    if (clash) err('family', `${id} and ${clash} are both ${meta.family}.`);
    families.set(meta.family, id);
    if (meta.shape !== 'recall') nonRecall += 1;
  });
  if (promptIds.length > 0 && nonRecall === 0) {
    issues.push({ level: 'warn', code: 'shape', message: 'Every prompt is recall; schedule at least one constraint, wordplay or lateral prompt.' });
  }
  return issues;
}

/** 32-bit FNV-1a, for deterministic tie-breaking. */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export interface SelectOptions {
  dateKey: string;
  schedule: readonly ScheduledDay[];
  prompts: readonly PromptMeta[];
  /** Last date each prompt ran, for cooldowns and least-recently-used ordering. */
  lastRun?: Readonly<Record<string, string>>;
  allowedStatuses?: readonly PromptStatus[];
  promptsPerDay?: number;
  cooldownDays?: number;
}

export interface Selection {
  dateKey: string;
  promptIds: string[];
  source: 'schedule' | 'fallback';
}

export function selectChallenge(options: SelectOptions): Selection {
  const {
    dateKey,
    schedule,
    prompts,
    lastRun = {},
    allowedStatuses = ['verified'],
    promptsPerDay = GAME_CONFIG.promptsPerDay,
    cooldownDays = GAME_CONFIG.rerunCooldownDays,
  } = options;

  const scheduled = schedule.find((d) => d.date === dateKey);
  if (scheduled) return { dateKey, promptIds: [...scheduled.prompts], source: 'schedule' };

  const eligible = prompts.filter((p) => {
    if (!allowedStatuses.includes(p.status)) return false;
    const last = lastRun[p.id];
    return last === undefined || daysBetween(last, dateKey) >= cooldownDays;
  });

  const order = (slot: number) => (a: PromptMeta, b: PromptMeta) => {
    const la = lastRun[a.id];
    const lb = lastRun[b.id];
    if (la !== lb) {
      if (la === undefined) return -1;
      if (lb === undefined) return 1;
      return la < lb ? -1 : 1;
    }
    return fnv1a(`${dateKey}:${slot}:${a.id}`) - fnv1a(`${dateKey}:${slot}:${b.id}`);
  };

  const chosen: PromptMeta[] = [];
  const usedFamilies = new Set<Family>();
  // Strictest pass first; each later pass relaxes one rule so a day is never blank.
  const passes: Array<(p: PromptMeta, slot: number) => boolean> = [
    (p, slot) => p.slots.includes(slot) && !usedFamilies.has(p.family),
    (p) => !usedFamilies.has(p.family),
    () => true,
  ];
  for (let slot = 1; slot <= promptsPerDay; slot++) {
    let pick: PromptMeta | undefined;
    for (const pass of passes) {
      pick = eligible
        .filter((p) => !chosen.includes(p) && pass(p, slot))
        .sort(order(slot))[0];
      if (pick) break;
    }
    if (!pick) throw new Error(`Not enough eligible prompts to fill ${dateKey}.`);
    chosen.push(pick);
    usedFamilies.add(pick.family);
  }
  return { dateKey, promptIds: chosen.map((p) => p.id), source: 'fallback' };
}
