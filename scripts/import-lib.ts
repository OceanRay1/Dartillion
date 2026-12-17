/**
 * Batch import: many drafted prompts from one YAML file (content/inbox.yaml),
 * written as prompt files, with their nicknames merged into content/aliases.yaml,
 * then populated and linted. See `npm run content:import` and docs/ADDING-PROMPTS.md.
 *
 * Nothing the AI wrote is trusted blindly: seeds are de-duplicated, a not-answer
 * that is also a seed is dropped, a prompt whose text is already in the game is
 * skipped, and populate and lint run on everything that was created.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { slugify } from '../server/ai/slug';
import { buildIndex, matchInput } from '../src/answers/matcher';
import { normalizeKey } from '../src/answers/normalize';
import { trapInputs } from '../src/content/negatives';
import { lintContent } from '../src/content/lint';
import { loadContent } from '../src/content/load';
import { FAMILIES, type Family } from '../src/schedule/select';
import { mergeAliasGroups, type IncomingGroup, type MergeResult } from './harvest/alias-registry';
import { populatePrompt } from './harvest/build';
import { nextPromptId, promptYaml } from './harvest/prompt-file';

/** A nickname group: "Dartmouth Aires | The Aires | Aires", a list of names, or { names, families, note }. */
const AliasEntry = z.union([
  z.string().min(3),
  z.array(z.string().min(1)).min(2),
  z.object({ names: z.array(z.string().min(1)).min(2), families: z.array(z.enum(FAMILIES)).optional(), note: z.string().optional() }).strict(),
]);

export const InboxItemSchema = z
  .object({
    text: z.string().min(8),
    family: z.enum(FAMILIES),
    scope: z.string().optional(),
    slots: z.array(z.number().int().min(1).max(5)).min(1).optional(),
    /** Most common first. "Name | nickname | nickname" adds per-prompt nicknames. */
    seed: z.array(z.string().min(1)).default([]),
    notAnswers: z.array(z.string().min(1)).default([]),
    /** Campus-wide nicknames for the registry (content/aliases.yaml); limited to this family unless the entry says otherwise. */
    aliases: z.array(AliasEntry).default([]),
    /** The seed answer to feature as the Lone Pine (by name or nickname). */
    lonePineCandidate: z.string().optional(),
    lonePineFact: z.string().min(10).max(220).optional(),
    /** Library sources to read as well (ids from `npm run content:library`). */
    use: z.array(z.string()).default([]),
    /** Default true: a seed-only prompt. Default false when `use` is given. */
    curated: z.boolean().optional(),
  })
  .strict();
export type InboxItem = z.infer<typeof InboxItemSchema>;

export interface ImportOptions {
  contentDir: string;
  inboxFile: string;
  dry?: boolean;
  offline?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ImportedPrompt {
  id: string;
  text: string;
  family: Family;
  seedCount: number;
  answers: number;
  lonePine: string;
  lonePineFactFrom: string;
  status: string;
  notes: string[];
  errors: string[];
  warnings: Array<{ code: string; message: string }>;
}

export interface ImportReport {
  prompts: ImportedPrompt[];
  skipped: string[];
  invalid: string[];
  aliases: Pick<MergeResult, 'namesAdded' | 'groupsCreated' | 'groupsExtended' | 'skipped'>;
  dry: boolean;
}

const keyOf = (s: string) => normalizeKey(s).replace(/ /g, '');

/** A seed line's names: the answer first, then its nicknames. */
const seedNames = (line: string) => line.split('|').map((s) => s.trim()).filter(Boolean);

function toGroup(entry: z.infer<typeof AliasEntry>, family: Family): IncomingGroup {
  if (typeof entry === 'string') return { names: seedNames(entry), families: [family] };
  if (Array.isArray(entry)) return { names: entry, families: [family] };
  return { names: entry.names, families: entry.families ?? [family], ...(entry.note ? { note: entry.note } : {}) };
}

/** One item, cleaned: seeds de-duplicated, conflicting not-answers dropped, Lone Pine resolved. */
export function prepareItem(item: InboxItem): { seed: string[]; notAnswers: string[]; lonePine: string; notes: string[] } {
  const notes: string[] = [];
  const seen = new Set<string>();
  const seed = item.seed.map((l) => seedNames(l).join(' | ')).filter((line) => {
    const head = seedNames(line)[0];
    if (!head) return false;
    const k = keyOf(head);
    if (seen.has(k)) {
      notes.push(`seed "${head}" listed twice; kept the first`);
      return false;
    }
    seen.add(k);
    return true;
  });

  // Every spelling a player could use for a seed answer.
  const names = new Map<string, string>();
  for (const line of seed) {
    const [head, ...nicks] = seedNames(line);
    for (const n of [head!, ...nicks]) if (!names.has(keyOf(n))) names.set(keyOf(n), head!);
  }
  const { index } = buildIndex(seed.map((line) => {
    const [head, ...nicks] = seedNames(line);
    return { id: head!, names: [head!, ...nicks] };
  }));
  const fromQuestion = new Set(trapInputs({ text: item.text }).map(keyOf));
  const notAnswers = [...new Set(item.notAnswers.map((n) => n.trim()).filter(Boolean))].filter((n) => {
    if (names.has(keyOf(n))) {
      notes.push(`notAnswer "${n}" is also a seed answer; kept the answer`);
      return false;
    }
    const r = matchInput(index, n);
    if (r.kind === 'match' || r.kind === 'ambiguous') {
      const hit = r.kind === 'match' ? r.answerId : r.candidates.join(', ');
      if (fromQuestion.has(keyOf(n))) {
        // The game already rejects words from the question, so the entry would only be a lint error.
        notes.push(`notAnswer "${n}" dropped: it's a word from the question (the game rejects those automatically) and it partly matches ${hit}`);
        return false;
      }
      notes.push(`notAnswer "${n}" would match ${hit}; kept, so lint will flag it for you to decide`);
    }
    return true;
  });

  let lonePine = 'auto';
  if (item.lonePineCandidate) {
    const head = names.get(keyOf(item.lonePineCandidate));
    if (head) lonePine = slugify(head) || 'auto';
    else notes.push(`lonePineCandidate "${item.lonePineCandidate}" is not in the seed list; the pipeline will pick one`);
  }
  return { seed, notAnswers, lonePine, notes };
}

function readInbox(file: string): { items: Array<{ index: number; item: InboxItem }>; invalid: string[] } {
  if (!existsSync(file)) throw new Error(`No inbox file at ${file}. Paste the AI's YAML there (see docs/ADDING-PROMPTS.md).`);
  const raw = parse(readFileSync(file, 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error('The inbox must be a YAML list: each item starts with "- text:".');
  const items: Array<{ index: number; item: InboxItem }> = [];
  const invalid: string[] = [];
  raw.forEach((r, index) => {
    const p = InboxItemSchema.safeParse(r);
    if (p.success) items.push({ index, item: p.data });
    else invalid.push(`item ${index + 1}${typeof (r as { text?: string })?.text === 'string' ? ` ("${(r as { text: string }).text.slice(0, 50)}")` : ''}: ${p.error.issues.map((i) => `${i.path.join('.') || 'item'} ${i.message}`).join('; ')}`);
  });
  return { items, invalid };
}

export async function importBatch(o: ImportOptions): Promise<ImportReport> {
  const dry = o.dry === true;
  const fetchImpl = o.fetchImpl ?? fetch;
  const { items, invalid } = readInbox(o.inboxFile);
  const { content } = loadContent(o.contentDir);
  const existingText = new Map(content.prompts.map(({ prompt }) => [keyOf(prompt.text), prompt.id]));

  const skipped: string[] = [];
  const reserved = new Set<string>();
  const planned: Array<{ id: string; item: InboxItem; prepared: ReturnType<typeof prepareItem> }> = [];
  for (const { index, item } of items) {
    const dupe = existingText.get(keyOf(item.text));
    if (dupe) {
      skipped.push(`item ${index + 1} "${item.text}" is already ${dupe}`);
      continue;
    }
    const unknown = item.use.filter((u) => !content.library?.[u]);
    if (unknown.length) {
      invalid.push(`item ${index + 1} ("${item.text.slice(0, 50)}"): not in the source library: ${unknown.join(', ')}`);
      continue;
    }
    if (!item.seed.length && !item.use.length) {
      invalid.push(`item ${index + 1} ("${item.text.slice(0, 50)}"): needs a seed list, or "use:" sources`);
      continue;
    }
    existingText.set(keyOf(item.text), '(this batch)');
    const id = nextPromptId(o.contentDir, item.family, reserved);
    reserved.add(id);
    planned.push({ id, item, prepared: prepareItem(item) });
  }

  // Nicknames first, so populate and lint see them.
  const groups = planned.flatMap(({ item }) => item.aliases.map((a) => toGroup(a, item.family)));
  const aliasFile = join(o.contentDir, 'aliases.yaml');
  const merged = mergeAliasGroups(existsSync(aliasFile) ? readFileSync(aliasFile, 'utf8') : '', groups);
  if (!dry && merged.text !== (existsSync(aliasFile) ? readFileSync(aliasFile, 'utf8') : '')) writeFileSync(aliasFile, merged.text);

  const prompts: ImportedPrompt[] = [];
  const scratch = dry ? mkdtempSync(join(tmpdir(), 'import-dry-')) : '';
  for (const { id, item, prepared } of planned) {
    const text = promptYaml({
      id,
      text: item.text,
      family: item.family,
      ...(item.scope ? { scope: item.scope } : {}),
      ...(item.slots ? { slots: item.slots.join(', ') } : {}),
      seed: prepared.seed,
      notAnswers: prepared.notAnswers,
      curated: item.curated ?? item.use.length === 0,
      lonePine: prepared.lonePine,
      ...(item.lonePineFact ? { lonePineFact: item.lonePineFact } : {}),
      use: item.use,
    });
    // A dry run fills a copy in a scratch folder, so nothing in content/ changes.
    const file = dry ? join(scratch, `${id}.yaml`) : join(o.contentDir, 'prompts', `${id}.yaml`);
    writeFileSync(file, text);
    const r = await populatePrompt(file, {
      contentDir: o.contentDir,
      cacheDir: join(o.contentDir, 'harvest-cache'),
      dictPath: '/usr/share/hunspell/en_US.dic',
      offline: o.offline === true,
      dry,
      fetchImpl,
    });
    prompts.push({
      id,
      text: item.text,
      family: item.family,
      seedCount: prepared.seed.length,
      answers: r.curated + r.harvested,
      lonePine: r.lonePine,
      lonePineFactFrom: r.lonePineFact,
      status: r.status,
      notes: prepared.notes,
      errors: r.errors,
      warnings: [],
    });
  }

  // Lint the real thing once everything is written (a dry run reports what populate itself found).
  if (!dry && prompts.length) {
    const issues = lintContent(loadContent(o.contentDir).content);
    for (const p of prompts) {
      for (const i of issues.filter((x) => x.promptId === p.id)) {
        if (i.level === 'error') p.errors.push(`${i.code}: ${i.message}`);
        else p.warnings.push({ code: i.code, message: i.message });
      }
      p.errors = [...new Set(p.errors)];
    }
  }
  return {
    prompts,
    skipped,
    invalid,
    aliases: { namesAdded: merged.namesAdded, groupsCreated: merged.groupsCreated, groupsExtended: merged.groupsExtended, skipped: merged.skipped },
    dry,
  };
}

/** The report as the text `content:import` prints. */
export function formatReport(r: ImportReport): string {
  const out: string[] = [];
  out.push(r.dry ? 'DRY RUN: nothing was written.' : 'Imported.');
  out.push('');
  for (const p of r.prompts) {
    out.push(`${p.id}  ${p.text}`);
    out.push(`    ${p.seedCount} seeds → ${p.answers} answers · Lone Pine: ${p.lonePine || '(none)'}${p.lonePineFactFrom === 'summary' ? ' (Wikipedia fact)' : p.lonePineFactFrom === 'hand' ? ' (your fact)' : p.lonePineFactFrom === 'listed' ? ' (placeholder fact)' : ''} · ${p.status}`);
    for (const n of p.notes) out.push(`    note: ${n}`);
    for (const e of p.errors) out.push(`    ERROR ${e}`);
    const by = new Map<string, { n: number; first: string }>();
    for (const w of p.warnings) by.set(w.code, { n: (by.get(w.code)?.n ?? 0) + 1, first: by.get(w.code)?.first ?? w.message });
    for (const [code, v] of by) out.push(`    warn ${code}${v.n > 1 ? ` ×${v.n}` : ''}: ${v.first.slice(0, 150)}`);
  }
  out.push('');
  const a = r.aliases;
  out.push(`Nicknames: ${a.namesAdded} new name${a.namesAdded === 1 ? '' : 's'} ${r.dry ? 'would be ' : ''}merged into content/aliases.yaml (${a.groupsCreated} new group${a.groupsCreated === 1 ? '' : 's'}, ${a.groupsExtended} extended)`);
  for (const s of a.skipped) out.push(`    skipped: ${s}`);
  for (const s of r.skipped) out.push(`Skipped: ${s}`);
  for (const s of r.invalid) out.push(`Invalid: ${s}`);
  const errors = r.prompts.reduce((n, p) => n + p.errors.length, 0);
  out.push('');
  out.push(`${r.prompts.length} prompt${r.prompts.length === 1 ? '' : 's'} ${r.dry ? 'ready to create' : 'created'}, ${errors} error${errors === 1 ? '' : 's'}${r.invalid.length ? `, ${r.invalid.length} invalid item${r.invalid.length === 1 ? '' : 's'}` : ''}.`);
  if (r.dry && r.prompts.length) out.push('Run again without --dry to write them.');
  return out.join('\n');
}
