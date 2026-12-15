/**
 * The nightly autopilot. Each step reads and writes the content folder, so
 * every change it makes lands in git as reviewable YAML.
 */
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { buildIndex, matchInput } from '../../src/answers/matcher';
import { GAME_CONFIG } from '../../src/engine/config';
import { lintContent } from '../../src/content/lint';
import { loadContent } from '../../src/content/load';
import { PromptSchema, type ContentBundle, type Prompt, type Source } from '../../src/content/schema';
import { estimateTier, type SignalId } from '../../src/rarity/rubric';
import { addDays, daysBetween } from '../../src/schedule/dateKey';
import { FAMILY_PREFIX, checkComposition, fnv1a, type Family, type PromptMeta, type PromptStatus } from '../../src/schedule/select';
import { slugify } from '../../server/ai/slug';
import type { Llm } from '../../server/ai/llm';
import { draftPrompt, verifyAnswer, type Found } from '../../server/ai/research';
import type { JudgmentStore } from '../../server/ai/store';

export interface DailyOptions {
  contentDir: string;
  today: string;
  llm: Llm | null;
  store: JudgmentStore | null;
  model: string;
  /** Statuses the live server will serve. */
  serve: PromptStatus[];
  aheadDays: number;
  maxVerify: number;
  maxGenerate: number;
  timeoutMs: number;
  log(line: string): void;
}

const SLOTS: Record<Family, number[]> = {
  life: [1, 2], place: [1, 2], trad: [2, 3], athletics: [2, 3], people: [3], history: [3, 5], hanover: [4], out: [4, 5], word: [5],
};

/** Starting points for new prompts; the researcher must still find 30+ sourced answers. */
export const IDEAS: Record<Exclude<Family, 'word'>, string[]> = {
  place: ['a building on the Dartmouth campus', 'somewhere on campus to study', 'something at Dartmouth named after a person', 'a Dartmouth residence hall or house community'],
  trad: ['a Dartmouth tradition from any season', 'a Homecoming tradition, past or present', 'a Green Key tradition, past or present'],
  life: ['a Dartmouth student organization', 'a Dartmouth a cappella or performance group', 'a Dartmouth acronym or abbreviation'],
  out: ['a Dartmouth Outing Club cabin, club or trip', 'a peak in New Hampshire’s White Mountains', 'a hiking trail near Hanover'],
  people: ['a Dartmouth president or famous professor', 'a Dartmouth athlete who went pro or to the Olympics', 'a Dartmouth alum in politics or government'],
  history: ['an event in Dartmouth history before 1900', 'a Dartmouth first or record'],
  athletics: ['a sport Dartmouth fields a varsity or club team in', 'a Dartmouth athletics venue or rivalry'],
  hanover: ['a body of water near Hanover', 'a landmark or attraction in the Upper Valley'],
};

export function reliabilityFor(url: string): Source['reliability'] {
  const host = new URL(url).hostname.replace(/^www\./, '');
  if (host.endsWith('dartmouth.edu') || host.endsWith('.gov') || host === 'dartmouthalumnimagazine.com') return 'primary';
  if (host === 'thedartmouth.com') return 'student_press';
  if (host.endsWith('wikipedia.org') || host.endsWith('wikipedia.com') || host.endsWith('wikiwand.com')) return 'tertiary';
  return 'secondary';
}

export function sourceIdFor(url: string): string {
  const host = slugify(new URL(url).hostname.replace(/^www\./, '')).slice(0, 24);
  return `web-${host}-${fnv1a(url).toString(36)}`;
}

const q = (s: string) => JSON.stringify(s);

function sourceYaml(id: string, f: Found, accessed: string): string {
  return `${id}:\n  title: ${q(f.title)}\n  publisher: ${q(f.publisher || new URL(f.url).hostname)}\n  url: ${q(f.url)}\n  accessed: ${accessed}\n  reliability: ${reliabilityFor(f.url)}\n`;
}

function ensureSource(o: DailyOptions, content: ContentBundle, f: Found): string {
  const id = sourceIdFor(f.url);
  if (!content.sources[id]) {
    appendFileSync(join(o.contentDir, 'sources.yaml'), `\n${sourceYaml(id, f, o.today)}`);
    content.sources[id] = { title: f.title, publisher: f.publisher, url: f.url, accessed: o.today, reliability: reliabilityFor(f.url) };
  }
  return id;
}

/** Step 1: confirm the live judge's new answers with web search; merge or revoke. */
export async function mergeLearned(o: DailyOptions): Promise<{ merged: number; revoked: number }> {
  if (!o.llm || !o.store) return { merged: 0, revoked: 0 };
  const { content } = loadContent(o.contentDir);
  const byId = new Map(content.prompts.map((p) => [p.prompt.id, p]));
  const pending = (await o.store.all()).filter((s) => s.judgment.valid && (s.judgment.status ?? 'live') === 'live');
  // One check per new answer, however many spellings players used.
  const seen = new Set<string>();
  let merged = 0;
  let revoked = 0;
  for (const item of pending.slice(0, o.maxVerify * 4)) {
    const { promptId, judgment } = item;
    const entry = byId.get(promptId);
    const tag = `${promptId}:${judgment.answerId}`;
    const siblings = pending.filter((p) => p.promptId === promptId && p.judgment.answerId === judgment.answerId);
    if (!entry || seen.has(tag)) continue;
    if (seen.size >= o.maxVerify) break;
    seen.add(tag);
    let ok = false;
    try {
      const v = await verifyAnswer(o.llm, { prompt: entry.prompt.text, scope: entry.prompt.scope, answer: judgment.canonical }, { model: o.model, timeoutMs: o.timeoutMs });
      if (v.confirmed && v.source) {
        const { index } = buildIndex(entry.prompt.answers.map((a) => ({ id: a.id, names: [a.canonical, ...a.aliases], exactOnly: a.exactOnly })), { fuzzy: entry.prompt.fuzzy });
        if (matchInput(index, judgment.canonical).kind === 'miss') {
          const sourceId = ensureSource(o, content, v.source);
          const aliases = [...new Set(siblings.map((s) => s.judgment.input.trim()).filter((a) => a.toLowerCase() !== judgment.canonical.toLowerCase()))].slice(0, 5);
          const id = uniqueId(entry.prompt, slugify(judgment.canonical) || judgment.answerId.slice(3));
          const signals = judgment.signals.length ? judgment.signals : (['glossary'] as SignalId[]);
          const line = `  - { id: ${id}, canonical: ${q(judgment.canonical)}, aliases: [${aliases.map(q).join(', ')}], sources: [${sourceId}], verification: needs_check, signals: [${signals.join(', ')}], note: ${q(`Added by the AI judge ${judgment.judgedAt.slice(0, 10)}; confirmed by web search. ${v.note}`.slice(0, 220))} }\n`;
          appendFileSync(join(o.contentDir, 'prompts', `${promptId}.yaml`), `\n  # Learned from players, ${o.today}.\n${line}`);
          entry.prompt.answers.push({ id, canonical: judgment.canonical, aliases, sources: [sourceId], signals, verification: 'needs_check', featurable: true, exactOnly: false });
          merged += 1;
        }
        ok = true;
      }
    } catch (e) {
      o.log(`verify ${promptId} "${judgment.canonical}" failed: ${(e as Error).message}`);
      continue; // try again tomorrow
    }
    for (const s of siblings) {
      await o.store.update(s.promptId, s.key, ok ? { ...s.judgment, status: 'merged' } : { ...s.judgment, valid: false, status: 'revoked' });
    }
    if (!ok) revoked += 1;
  }
  o.log(`learned answers: ${merged} merged, ${revoked} revoked`);
  return { merged, revoked };
}

function uniqueId(prompt: Prompt, base: string): string {
  const ids = new Set(prompt.answers.map((a) => a.id));
  let id = base.replace(/^-+|-+$/g, '') || 'answer';
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  return id;
}

function metas(content: ContentBundle, serve: PromptStatus[]): PromptMeta[] {
  return content.prompts.map((p) => p.prompt).filter((p) => serve.includes(p.status));
}

/** Step 2: make sure the next `aheadDays` days are scheduled. Returns the first date it couldn't fill. */
export function topUpSchedule(o: DailyOptions): { added: string[]; stuckOn: string | null } {
  const { content } = loadContent(o.contentDir);
  const pool = metas(content, o.serve);
  const byId = new Map(pool.map((p) => [p.id, p]));
  const schedule = [...content.schedule.days];
  const start = daysBetween(content.schedule.launch, o.today) > 0 ? o.today : content.schedule.launch;
  const added: string[] = [];
  for (let i = 0; i < o.aheadDays; i++) {
    const date = addDays(start, i);
    if (schedule.some((d) => d.date === date)) continue;
    const lastRun: Record<string, string> = {};
    for (const d of schedule) for (const id of d.prompts) if (daysBetween(d.date, date) > 0 && (!lastRun[id] || lastRun[id]! < d.date)) lastRun[id] = d.date;
    const fresh = pool.filter((p) => !lastRun[p.id] || daysBetween(lastRun[p.id]!, date) >= GAME_CONFIG.rerunCooldownDays);
    const picked = assignDay(fresh, date);
    if (!picked || checkComposition(picked, byId).some((c) => c.level === 'error')) return { added, stuckOn: date };
    schedule.push({ date, prompts: picked });
    appendFileSync(join(o.contentDir, 'schedule.yaml'), `  - date: ${date}\n    prompts: [${picked.join(', ')}]\n`);
    added.push(date);
  }
  return { added, stuckOn: null };
}

/**
 * A valid day: one prompt per slot, five different families. Backtracking,
 * so a scarce slot-5 prompt isn't spent on slot 3. Never-run prompts first,
 * then a per-date hash, so the result is deterministic.
 */
export function assignDay(fresh: readonly PromptMeta[], date: string, slots = GAME_CONFIG.promptsPerDay): string[] | null {
  const order = [...fresh].sort((a, b) => fnv1a(`${date}:${a.id}`) - fnv1a(`${date}:${b.id}`));
  const chosen: PromptMeta[] = [];
  const walk = (slot: number): boolean => {
    if (slot > slots) return true;
    for (const p of order) {
      if (!p.slots.includes(slot) || chosen.includes(p) || chosen.some((c) => c.family === p.family)) continue;
      chosen.push(p);
      if (walk(slot + 1)) return true;
      chosen.pop();
    }
    return false;
  };
  return walk(1) ? chosen.map((p) => p.id) : null;
}

/** Which families each day slot can draw from when researching new prompts. */
const SLOT_FAMILIES: Record<number, Family[]> = {
  1: ['life', 'place'],
  2: ['trad', 'athletics', 'place'],
  3: ['people', 'history', 'trad'],
  4: ['hanover', 'out'],
  5: ['history', 'out'],
};

/**
 * Plans one day slot by slot: use a fresh prompt where one fits, and name a
 * family to research for each slot that can't be filled.
 */
export function familiesNeeded(o: DailyOptions, date: string): Family[] {
  const { content } = loadContent(o.contentDir);
  const lastRun: Record<string, string> = {};
  for (const d of content.schedule.days) for (const id of d.prompts) if (!lastRun[id] || lastRun[id]! < d.date) lastRun[id] = d.date;
  const fresh = metas(content, o.serve).filter((p) => !lastRun[p.id] || daysBetween(lastRun[p.id]!, date) >= GAME_CONFIG.rerunCooldownDays);
  const usedFamilies = new Set<Family>();
  const usedPrompts = new Set<string>();
  const needed: Family[] = [];
  for (let slot = 1; slot <= GAME_CONFIG.promptsPerDay; slot++) {
    const fit = fresh.find((p) => !usedPrompts.has(p.id) && !usedFamilies.has(p.family) && p.slots.includes(slot));
    if (fit) {
      usedPrompts.add(fit.id);
      usedFamilies.add(fit.family);
      continue;
    }
    const family = (SLOT_FAMILIES[slot] ?? []).find((f) => !usedFamilies.has(f));
    if (family) {
      needed.push(family);
      usedFamilies.add(family);
    }
  }
  return needed;
}

function nextId(contentDir: string, family: Family): string {
  const prefix = FAMILY_PREFIX[family];
  const nums = readdirSync(join(contentDir, 'prompts'))
    .map((f) => new RegExp(`^${prefix}-(\\d{4})\\.yaml$`).exec(f)?.[1])
    .filter(Boolean)
    .map(Number);
  return `${prefix}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0')}`;
}

/** Step 3: research new prompts; keep only those that pass every content rule. */
export async function generatePrompts(o: DailyOptions, families: Family[]): Promise<string[]> {
  if (!o.llm) return [];
  const created: string[] = [];
  for (const family of families.slice(0, o.maxGenerate)) {
    if (family === 'word') continue;
    const { content } = loadContent(o.contentDir);
    const used = content.prompts.map((p) => p.prompt.text);
    const ideas = IDEAS[family];
    const idea = ideas[fnv1a(`${o.today}:${family}`) % ideas.length]!;
    try {
      const draft = await draftPrompt(o.llm, { family, idea, avoid: used }, { model: o.model, timeoutMs: o.timeoutMs });
      const id = nextId(o.contentDir, family);
      const sources: Record<string, Source> = {};
      const sid = (f: Found) => {
        const k = sourceIdFor(f.url);
        sources[k] = { title: f.title, publisher: f.publisher || new URL(f.url).hostname, url: f.url, accessed: o.today, reliability: reliabilityFor(f.url) };
        return k;
      };
      const ids = new Set<string>();
      const answers = draft.answers.map((a) => {
        let aid = slugify(a.canonical) || 'answer';
        for (let n = 2; ids.has(aid); n++) aid = `${slugify(a.canonical)}-${n}`;
        ids.add(aid);
        // An answer counts as verified only when its source isn't a wiki or list site.
        const verification = reliabilityFor(a.source.url) === 'tertiary' ? ('needs_check' as const) : ('verified' as const);
        return { id: aid, canonical: a.canonical, aliases: a.aliases, sources: [sid(a.source)], signals: a.signals.length ? a.signals : ['glossary'], verification, ...(a.note ? { note: a.note } : {}) };
      });
      const deepEnough = (a: (typeof answers)[number]) => a.verification === 'verified' && ['croo', 'rauner'].includes(estimateTier(a.signals as SignalId[]).tier);
      const picked = answers.find((a) => a.canonical.toLowerCase() === draft.lonePine.toLowerCase());
      // If the model's pick isn't deep or well-sourced enough, use the deepest verified answer.
      const lone = picked && deepEnough(picked)
        ? picked
        : [...answers].filter(deepEnough).sort((x, y) => estimateTier(x.signals as SignalId[]).score - estimateTier(y.signals as SignalId[]).score)[0];
      if (!lone) throw new Error('no answers');
      Object.assign(lone, { fact: { text: draft.fact.text, sources: [sid(draft.fact.source)] } });
      const prompt = PromptSchema.parse({
        id, text: draft.text, scope: draft.scope, family, shape: 'recall', slots: SLOTS[family], status: 'sourced',
        lonePine: lone.id, notes: `Researched automatically on ${o.today} (idea: ${idea}). AI-sourced; needs a human review to become verified.`,
        answers,
      });
      const file = `content/prompts/${id}.yaml`;
      const trial: ContentBundle = { ...content, sources: { ...content.sources, ...sources }, prompts: [...content.prompts, { file, prompt }] };
      const errors = lintContent(trial).filter((i) => i.level === 'error' && i.promptId === id);
      if (errors.length) {
        o.log(`draft ${family} "${draft.text}" rejected: ${errors.slice(0, 3).map((e) => e.code).join(', ')}`);
        continue;
      }
      const newSources = Object.entries(sources).filter(([k]) => !content.sources[k]);
      if (newSources.length) appendFileSync(join(o.contentDir, 'sources.yaml'), `\n# Researched ${o.today} for ${id}\n${newSources.map(([k, s]) => sourceYaml(k, s, o.today)).join('')}`);
      writeFileSync(join(o.contentDir, 'prompts', `${id}.yaml`), `# Researched automatically on ${o.today}. Review before marking verified.\n${stringify(prompt, { lineWidth: 0 })}`);
      created.push(id);
      o.log(`new prompt ${id}: ${prompt.text} (${answers.length} answers)`);
    } catch (e) {
      o.log(`draft ${family} failed: ${(e as Error).message}`);
    }
  }
  return created;
}

export async function runDaily(o: DailyOptions): Promise<{ merged: number; revoked: number; created: string[]; scheduled: string[]; stuckOn: string | null }> {
  const learned = await mergeLearned(o);
  let top = topUpSchedule(o);
  const created: string[] = [];
  let tries = 0;
  while (top.stuckOn && o.llm && tries < 2) {
    tries += 1;
    const need = familiesNeeded(o, top.stuckOn);
    if (!need.length) break;
    const made = await generatePrompts(o, need);
    created.push(...made);
    if (!made.length) break;
    const again = topUpSchedule(o);
    top = { added: [...top.added, ...again.added], stuckOn: again.stuckOn };
  }
  if (top.stuckOn) o.log(`could not schedule ${top.stuckOn}: not enough fresh prompts; the server will recycle older ones that day`);
  return { ...learned, created, scheduled: top.added, stuckOn: top.stuckOn };
}

export { parse as parseYaml, readFileSync };
