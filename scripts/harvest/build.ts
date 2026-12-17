/**
 * Populating one prompt: seeds + every harvest source → answers with
 * sources, spellings, rarity and a Lone Pine. Everything above the marker
 * line in the YAML is hand-written and kept; everything below is
 * regenerated on each run.
 *
 * Rarity is deterministic and evidence-based:
 *   seed position (most common first) + how many independent sources list it.
 *
 * What gets in (no AI, so the rule has to be about evidence):
 *   - every seed (hand-written) answer;
 *   - a harvested name from a trusted list source (Wikidata query, category,
 *     dictionary, Wikipedia table or bullet list, or `trust: true`);
 *   - a harvested name that two different websites agree on.
 * Anything else, such as one link on one page, is written to
 * reports/review/<ID>.md for a person to add with `npm run content:add`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { parse } from 'yaml';
import { compactKey, normalizeKey } from '../../src/answers/normalize';
import { lintContent, STARTER_SOURCE } from '../../src/content/lint';
import { loadContent } from '../../src/content/load';
import { ALIAS_KINDS, AnswerSchema, HarvestSchema, PromptSchema, resolveHarvest, type HarvestRef, type Answer, type ContentBundle, type Harvest, type Prompt } from '../../src/content/schema';
import type { SignalId } from '../../src/rarity/rubric';
import { estimateTier } from '../../src/rarity/rubric';
import { slugify } from '../../server/ai/slug';
import { fnv1a } from '../../src/schedule/select';
import { pickPage, pickWikitext } from './extract';
import { ensureCitations } from './citations';
import { factSentence, fetchAliases, fetchSource, wikipediaSummaries, type FetchOptions } from './fetch';
import { cleanName, cleanRedirects, expandAliases, isSiteNavigation } from './names';

export const MARKER = '  # --- Harvested by `npm run content:populate`. Regenerated on every run; edit above this line. ---';
export const STARTER = STARTER_SOURCE;

const Draft = PromptSchema.omit({ answers: true }).extend({ answers: z.array(AnswerSchema).default([]) });

export interface SourceReport {
  source: string;
  kind: string;
  ok: boolean;
  from?: 'live' | 'cache';
  names: number;
  error?: string;
  warning?: string;
  /** Other names collected (redirects, alternative labels) that were kept. */
  aliases?: number;
}

/** A harvested name that wasn't backed up well enough to count. */
export interface ReviewItem {
  name: string;
  sources: string[];
}

export interface PopulateReport {
  promptId: string;
  sources: SourceReport[];
  harvested: number;
  curated: number;
  status: string;
  lonePine: string;
  errors: string[];
  /** Names left out for lack of evidence. */
  review: ReviewItem[];
  /** Why the prompt is draft rather than sourced. */
  blockers: string[];
  /** Every accepted answer's canonical name, Lone Pine first. */
  accepted: string[];
  /** Sources.yaml entries added because the prompt used a source with no citation. */
  citationsAdded: string[];
  /** Other names kept across all sources (redirects and alternative labels). */
  aliasesAdded: number;
  /** Where the Lone Pine's fact came from. */
  lonePineFact: 'hand' | 'summary' | 'listed' | 'none';
}

interface Group {
  canonical: string;
  variants: Set<string>;
  extraAliases: Set<string>;
  sources: Set<string>;
  seedRank: number | null;
  /** How well known the thing is (Wikipedia language editions), when a source says. */
  fame?: number;
  /** Other names from redirects and alternative labels, already checked for collisions. */
  redirects?: Set<string>;
}

/**
 * Rarity for answers without a seed position: rank by fame within the prompt.
 * The best-known tenth reads as common, the obscure half as deep cuts.
 */
export function fameScore(fame: number, all: readonly number[]): number {
  if (!all.length) return 0;
  const below = all.filter((f) => f < fame).length / all.length;
  return below >= 0.9 ? 4 : below >= 0.7 ? 3 : below >= 0.4 ? 1 : 0;
}

/**
 * Lone Pine for a prompt with no seed list: among the deep answers, the best
 * known one (a deep cut people could still find). Without fame data, a fixed
 * pick by prompt id, so it's stable night to night and not just "last
 * alphabetically".
 */
export function seedlessPick(pool: readonly Answer[], fame: ReadonlyMap<string, number>, promptId: string): Answer | undefined {
  if (!pool.length) return undefined;
  const known = pool.filter((a) => fame.has(a.id));
  if (known.length) return [...known].sort((x, y) => fame.get(y.id)! - fame.get(x.id)! || x.canonical.localeCompare(y.canonical))[0];
  const sorted = [...pool].sort((x, y) => x.canonical.localeCompare(y.canonical));
  return sorted[fnv1a(promptId) % sorted.length];
}

/** A source whose every name is an answer: a curated list, not a web page's links. */
export function isTrusted(spec: Harvest): boolean {
  const flag = spec.trusted ?? spec.trust;
  if (flag !== undefined) return flag;
  // Official Dartmouth pages are trusted when the rule cuts out one part of the
  // page (between two phrases, or a pattern). A whole page is mostly menus
  // ("Admissions", "Financial Aid"), and a `keep` filter alone lets through
  // anything that happens to match ("House Communities" for a residence hall).
  if (spec.kind === 'page' && isOfficial(spec.url) && (spec.between || spec.pattern)) return true;
  if (spec.kind === 'sparql' || spec.kind === 'category' || spec.kind === 'dictionary') return true;
  if (spec.kind === 'wikipedia') return spec.pick === 'cells' || spec.pick === 'bullets';
  return false;
}

/** An official *.dartmouth.edu page. */
export function isOfficial(url: string | undefined): boolean {
  try {
    return /(^|\.)dartmouth\.edu$/.test(new URL(url ?? '').hostname);
  } catch {
    return false;
  }
}

/** Which website a source reads, so two pages of one site don't count as agreement. */
export function siteOf(spec: Harvest): string {
  if (spec.kind === 'wikipedia' || spec.kind === 'category') return 'wikipedia';
  if (spec.kind === 'sparql') return 'wikidata';
  if (spec.kind === 'dictionary') return 'dictionary';
  try {
    const host = new URL(spec.url ?? '').hostname.replace(/^www\./, '');
    // dining.dartmouth.edu and admissions.dartmouth.edu are both Dartmouth, but
    // different offices maintain them, so they count as different sites.
    return host;
  } catch {
    return spec.source;
  }
}

/** "ice hockey" → "Ice hockey"; anything with a capital already is left alone. */
export function displayCase(name: string): string {
  if (/[A-Z]/.test(name) || !/^[a-z]/.test(name)) return name;
  return name[0]!.toUpperCase() + name.slice(1);
}

/** Names from one fetched source. */
export function namesFrom(spec: Harvest, text: string): string[] {
  if (spec.kind === 'wikipedia') return pickWikitext(text, spec);
  if (spec.kind === 'page') return pickPage(text, spec);
  return text.split('\n');
}

export function seedScore(rank: number, total: number): number {
  const f = rank / Math.max(1, total);
  return f < 0.2 ? 3 : f < 0.5 ? 2 : f < 0.8 ? 1 : 0;
}

export function signalsFor(score: number, isWord: boolean): SignalId[] {
  if (isWord) return ['dictionary'];
  if (score >= 4) return ['signature', 'campus_famous'];
  if (score === 3) return ['campus_famous', 'media_staple'];
  if (score >= 1) return ['media_staple'];
  return ['niche'];
}

const q = (s: string) => JSON.stringify(s);

export async function populatePrompt(
  file: string,
  o: FetchOptions & { contentDir: string; dry?: boolean; log?: (s: string) => void; /** Collect aliases for every wikipedia, category and sparql rule that doesn't say otherwise. */ aliases?: boolean;
    /** Rules to use when the prompt's own harvest is empty (discovery on a dry run). */ harvest?: Array<Harvest | HarvestRef> },
): Promise<PopulateReport> {
  const text = readFileSync(file, 'utf8');
  const head = text.includes(MARKER) ? text.slice(0, text.indexOf(MARKER)).replace(/\s+$/, '\n') : text.replace(/\s+$/, '\n');
  const raw = (parse(head) ?? {}) as Record<string, unknown>;
  raw.answers ??= [];
  const draft = Draft.parse(raw);
  const { content } = loadContent(o.contentDir);
  const isWord = draft.shape === 'wordplay';

  // Everything hand-written wins; harvested names it already accepts are skipped.
  const taken = new Map<string, string>();
  for (const a of draft.answers) for (const n of [a.canonical, ...a.aliases]) taken.set(compactKey(normalizeKey(n)), a.id);
  const blocklistFile = join(o.contentDir, 'blocklist.txt');
  const blocklist = existsSync(blocklistFile) ? readFileSync(blocklistFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : [];
  const blocked = new Set([...draft.notAnswers, ...blocklist].map((n) => compactKey(normalizeKey(n))));

  const groups = new Map<string, Group>();
  const sortedIndex = new Map<string, string>();
  /** A seed's nicknames point at its group, so "Ultimate" on a page backs up "ultimate frisbee | ultimate". */
  const nickIndex = new Map<string, string>();
  const keyOf = (n: string) => compactKey(normalizeKey(n));
  // Grouping ignores a plural last word, so "Foco Cookies" and "FoCo cookie" are one answer.
  const stem = (n: string) => {
    const w = normalizeKey(n).split(' ');
    const last = w[w.length - 1] ?? '';
    // "library"/"libraries" and "cookie"/"cookies" meet at the same internal key.
    if (last.length > 3) w[w.length - 1] = last.replace(/y$/, 'ie').replace(/([^s])s$/, '$1');
    return w;
  };
  const groupOf = (n: string) => stem(n).join('');
  const sortedOf = (n: string) => stem(n).sort().join('');
  const fameOf = new Map<string, number>();
  const addName = (name: string, aliases: string[], source: string, seedRank: number | null) => {
    const k = keyOf(name);
    if (!k || taken.has(k) || blocked.has(k) || taken.has(groupOf(name))) return;
    const g = groupOf(name);
    const existing =
      groups.get(g) ??
      (sortedIndex.has(sortedOf(name)) ? groups.get(sortedIndex.get(sortedOf(name))!) : undefined) ??
      (nickIndex.has(k) ? groups.get(nickIndex.get(k)!) : undefined);
    if (existing) {
      existing.sources.add(source);
      existing.variants.add(name);
      aliases.forEach((a) => existing.extraAliases.add(a));
      if (seedRank !== null && existing.seedRank === null) {
        existing.seedRank = seedRank;
        existing.canonical = name; // a hand-typed seed has the best casing
      }
      return;
    }
    groups.set(g, { canonical: name, variants: new Set([name]), extraAliases: new Set(aliases), sources: new Set([source]), seedRank });
    sortedIndex.set(sortedOf(name), g);
    if (seedRank !== null) for (const nick of aliases) if (keyOf(nick) && !nickIndex.has(keyOf(nick))) nickIndex.set(keyOf(nick), g);
  };

  // A seed can carry its nicknames: "Economics | econ | ec".
  draft.seed.forEach((s, i) => {
    const [name, ...nicks] = s.split('|').map((x) => x.trim()).filter(Boolean);
    if (name) addName(name, nicks, STARTER, i);
  });

  const reports: SourceReport[] = [];
  // Any source without a citation gets one in sources.yaml (in memory only on a dry run).
  const rules = draft.harvest.length ? draft.harvest : (o.harvest ?? []);
  const citationsAdded = ensureCitations(content, rules, { contentDir: o.contentDir, ...(o.dry ? { dry: true } : {}) });
  const harvest = rules.map((h) => {
    const spec = resolveHarvest(h, content.library ?? {});
    return o.aliases && spec.aliases === undefined && ALIAS_KINDS.has(spec.kind) ? { ...spec, aliases: true } : spec;
  });
  const specOf = new Map(harvest.map((h) => [h.source, h]));
  for (const spec of harvest) {
    try {
      const got = await fetchSource(spec, { ...o, ...(draft.letters ? { letters: draft.letters } : {}), ...(draft.minLength ? { minLength: draft.minLength } : {}) });
      let n = 0;
      for (const line of namesFrom(spec, got.text)) {
        const [rawName, fameText] = line.split('\t');
        const c = cleanName(rawName ?? '', spec);
        if (!c) continue;
        if (spec.kind === 'page' && isSiteNavigation(c.name)) continue;
        n += 1;
        addName(c.name, c.aliases, spec.source, null);
        const fame = Number(fameText);
        if (fameText && Number.isFinite(fame)) fameOf.set(groupOf(c.name), Math.max(fameOf.get(groupOf(c.name)) ?? 0, fame));
      }
      reports.push({ source: spec.source, kind: spec.kind, ok: true, from: got.from, names: n, ...(got.warning ? { warning: got.warning } : {}) });
    } catch (e) {
      reports.push({ source: spec.source, kind: spec.kind, ok: false, names: 0, error: (e as Error).message.slice(0, 160) });
    }
  }

  // Evidence gate: a seed, a trusted list, or two different websites.
  const review: ReviewItem[] = [];
  const admitted = [...groups.values()].filter((g) => {
    if (g.seedRank !== null) return true;
    const specs = [...g.sources].map((s) => specOf.get(s)).filter((x): x is Harvest => !!x);
    if (specs.some(isTrusted)) return true;
    if (new Set(specs.map(siteOf)).size >= 2) return true;
    review.push({ name: g.canonical, sources: [...g.sources].sort() });
    return false;
  });
  // Other names for the accepted answers: Wikipedia redirects and Wikidata alternative labels.
  // A name is dropped when it is also another answer's name, when two answers both claim it,
  // or when it's on the blocklist, so an alias can never make a guess ambiguous.
  let aliasesAdded = 0;
  const claims = new Map<string, Set<Group>>();
  const wanted = new Map<Group, Set<string>>();
  const perSource = new Map<string, Array<[Group, string]>>();
  for (const spec of harvest.filter((s) => s.aliases)) {
    const members = admitted.filter((g) => g.sources.has(spec.source));
    const fetched = await fetchAliases(spec, members.flatMap((g) => [...g.variants]), o);
    const byKey = new Map(Object.entries(fetched.map).map(([title, names]) => [keyOf(title), names]));
    const pairs: Array<[Group, string]> = [];
    perSource.set(spec.source, pairs);
    for (const g of members) {
      const raw = [...g.variants].flatMap((v) => byKey.get(keyOf(v)) ?? []);
      for (const alias of cleanRedirects(g.canonical, raw)) {
        const k = keyOf(alias);
        if (!k || blocked.has(k) || taken.has(k)) continue;
        (claims.get(k) ?? claims.set(k, new Set()).get(k)!).add(g);
        (wanted.get(g) ?? wanted.set(g, new Set()).get(g)!).add(alias);
        pairs.push([g, alias]);
      }
    }
    const report = reports.find((r) => r.source === spec.source);
    if (report && fetched.warning && !report.warning) report.warning = fetched.warning;
  }
  const nameOwner = new Map<string, Group>();
  for (const g of admitted) for (const n of [g.canonical, ...g.variants, ...g.extraAliases]) nameOwner.set(keyOf(n), g);
  for (const [g, aliases] of wanted) {
    g.redirects = new Set([...aliases].filter((a) => {
      const k = keyOf(a);
      const owner = nameOwner.get(k);
      return (!owner || owner === g) && claims.get(k)!.size === 1;
    }));
    aliasesAdded += g.redirects.size;
  }
  for (const [source, pairs] of perSource) {
    const report = reports.find((r) => r.source === source);
    if (report) report.aliases = pairs.filter(([g, a]) => g.redirects?.has(a)).length;
  }

  for (const g of admitted) if (!isWord) g.canonical = displayCase(g.canonical);
  for (const [key, g] of groups) if (fameOf.has(key)) g.fame = fameOf.get(key);
  const fames = admitted.filter((g) => g.seedRank === null && g.fame !== undefined).map((g) => g.fame!);

  // Score, spell, and settle alias collisions across the whole prompt.
  const strong = (id: string) => ['primary', 'student_press', 'secondary', 'internal'].includes(content.sources[id]?.reliability ?? '');
  const seedTotal = draft.seed.length;
  const built = admitted.map((g) => {
    const harvestSources = [...g.sources].filter((s) => s !== STARTER).length;
    const base = g.seedRank !== null ? seedScore(g.seedRank, seedTotal) : g.fame !== undefined ? fameScore(g.fame, fames) : 0;
    const score = base + Math.min(2, Math.max(0, harvestSources - 1)) + (g.seedRank !== null && harvestSources > 0 ? 1 : 0);
    const aliases = new Set([...g.variants, ...g.extraAliases, ...expandAliases(g.canonical, draft.aliasRules, [...g.extraAliases])]);
    aliases.delete(g.canonical);
    return { g, score, aliases, redirects: [...(g.redirects ?? [])], verified: [...g.sources].some(strong) };
  });
  const canonKeys = new Set([...built.map((b) => keyOf(b.g.canonical)), ...taken.keys()]);
  // A short form two answers share goes to the more common one ("Collis" → Collis Café, not Collis Market).
  const rank = (b: (typeof built)[number]) => [b.g.seedRank ?? 1e9, -b.g.sources.size, b.g.canonical.length] as const;
  const better = (a: (typeof built)[number], b: (typeof built)[number]) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2];
  };
  const winner = new Map<string, (typeof built)[number]>();
  for (const b of built) for (const k of new Set([...b.aliases].map(keyOf))) {
    const cur = winner.get(k);
    if (!cur || better(b, cur)) winner.set(k, b);
  }
  const usedIds = new Set(draft.answers.map((a) => a.id));
  const answers: Answer[] = [];
  const fameById = new Map<string, number>();
  for (const b of built.sort((x, y) => (x.g.seedRank ?? 1e9) - (y.g.seedRank ?? 1e9) || x.g.canonical.localeCompare(y.g.canonical))) {
    const aliases = [...b.aliases].filter((a) => {
      const k = keyOf(a);
      return k && k !== keyOf(b.g.canonical) && winner.get(k) === b && !canonKeys.has(k) && !blocked.has(k);
    });
    // Redirects ride after the others (at most 6), and never take a spelling another answer already uses.
    const others = new Set(aliases.slice(0, 10).map(keyOf));
    const redirects = b.redirects.filter((a) => {
      const k = keyOf(a);
      return k && k !== keyOf(b.g.canonical) && !others.has(k) && (!winner.has(k) || winner.get(k) === b) && !canonKeys.has(k) && !blocked.has(k);
    }).slice(0, 6);
    let id = slugify(b.g.canonical) || 'answer';
    for (let n = 2; usedIds.has(id); n++) id = `${slugify(b.g.canonical)}-${n}`;
    usedIds.add(id);
    if (b.g.fame !== undefined) fameById.set(id, b.g.fame);
    const sources = [...b.g.sources].sort((x, y) => Number(x === STARTER) - Number(y === STARTER));
    const listed = sources.filter((s) => s !== STARTER).length;
    answers.push({
      id,
      canonical: b.g.canonical,
      aliases: [...aliases.slice(0, 10), ...redirects],
      sources,
      signals: signalsFor(b.score, isWord),
      verification: b.verified ? 'verified' : 'needs_check',
      featurable: true,
      exactOnly: false,
      note: `${b.g.seedRank !== null ? 'On the starter list. ' : ''}Listed by ${listed} harvested source${listed === 1 ? '' : 's'}.`,
    });
  }

  // Lone Pine: keep a hand-written one, or the one already named in the YAML
  // if it's a seed answer (so it doesn't change every night). Otherwise
  // pick the deepest answer we're sure of: a seed answer (rarest first) that a
  // harvest also confirms, then any seed answer, then (prompts without seeds)
  // a trusted-list answer. A name from one web page is never in `answers`, so
  // it can never be picked.
  let lonePine = draft.answers.some((a) => a.id === draft.lonePine) ? draft.lonePine : '';
  if (!lonePine) {
    const deep = (a: Answer) => ['uga', 'croo'].includes(estimateTier(a.signals).tier);
    const seeded = (a: Answer) => a.sources.includes(STARTER);
    const confirmed = (a: Answer) => a.sources.some((s) => s !== STARTER);
    const longestWord = isWord ? [...answers].filter((a) => a.verification === 'verified').sort((x, y) => y.canonical.length - x.canonical.length || x.canonical.localeCompare(y.canonical))[0] : undefined;
    const rarestFirst = [...answers].reverse();
    const pick =
      // The one already named in the YAML, if it's a seed answer or you wrote a fact for it.
      answers.find((a) => a.id === draft.lonePine && (a.sources.includes(STARTER) || !!draft.lonePineFact)) ??
      longestWord ??
      rarestFirst.find((a) => seeded(a) && confirmed(a) && a.sources.some(strong)) ??
      rarestFirst.find((a) => seeded(a) && confirmed(a)) ??
      rarestFirst.find(seeded) ??
      seedlessPick(answers.filter(deep).length ? answers.filter(deep) : answers, fameById, draft.id);
    if (pick) {
      const src = pick.sources.find(strong) ?? pick.sources.find((s) => s !== STARTER) ?? pick.sources[0]!;
      const title = content.sources[src]?.title ?? src;
      if (isWord && !deep(pick)) pick.signals = ['niche', 'hard_to_spot'];
      if (!deep(pick)) pick.signals = ['niche'];
      pick.fact = draft.lonePineFact
        ? { text: draft.lonePineFact, sources: [src] }
        : { text: `${pick.canonical} is listed in ${title.replace(/\.$/, '')}.`, sources: [src] };
      lonePine = pick.id;
      // Lone Pine goes first so readers see it.
      answers.splice(answers.indexOf(pick), 1);
      answers.unshift(pick);
    }
  }

  // The Lone Pine's fact: a hand-written one wins; otherwise the first sentence of
  // its Wikipedia article (only when that article is about this answer), cited to
  // the article. The "X is listed in Y" filler is the last resort.
  let lonePineFact: PopulateReport['lonePineFact'] = 'none';
  const lone = answers.find((a) => a.id === lonePine);
  if (lone) {
    if (draft.lonePineFact) lonePineFact = 'hand';
    else if (!isWord) {
      const names = [lone.canonical, ...lone.aliases.slice(0, 3)];
      const own = new Set(names.map((n) => normalizeKey(n)));
      const sums = await wikipediaSummaries(names, o);
      for (const n of names) {
        const sum = sums[n];
        if (!sum || !own.has(normalizeKey(sum.title))) continue;
        const sentence = factSentence(sum.extract);
        if (!sentence) continue;
        const src = `wiki-${slugify(sum.title)}`.slice(0, 60);
        citationsAdded.push(...ensureCitations(content, [HarvestSchema.parse({ source: src, kind: 'wikipedia', page: sum.title })], { contentDir: o.contentDir, ...(o.dry ? { dry: true } : {}) }));
        lone.fact = { text: sentence, sources: [src] };
        lonePineFact = 'summary';
        break;
      }
    }
    if (lonePineFact === 'none' && lone.fact) lonePineFact = 'listed';
  }

  // Sourced when every rule passes; otherwise draft. A verified prompt is never downgraded here.
  const prompt = (status: Prompt['status']): Prompt => ({ ...draft, status, lonePine, answers: [...draft.answers, ...answers] });
  const errorsFor = (p: Prompt) => {
    const bundle: ContentBundle = { ...content, prompts: [...content.prompts.filter((x) => x.prompt.id !== p.id), { file, prompt: p }] };
    return lintContent(bundle).filter((i) => i.level === 'error' && i.promptId === p.id);
  };
  let status: Prompt['status'] = draft.status === 'verified' ? 'verified' : 'sourced';
  let errors = errorsFor(prompt(status));
  let blockers: string[] = [];
  if (errors.length && status === 'sourced') {
    blockers = errors.map((e) => `${e.code}: ${e.message}`);
    status = 'draft';
    errors = errorsFor(prompt(status));
  }

  if (!o.dry) {
    // Names that didn't make it, for a person to look over.
    const reviewDir = join(o.contentDir, '..', 'reports', 'review');
    const reviewFile = join(reviewDir, `${draft.id}.md`);
    if (review.length) {
      mkdirSync(reviewDir, { recursive: true });
      const rows = review.sort((a, b) => a.name.localeCompare(b.name)).map((r) => `- ${r.name}  (${r.sources.join(', ')})`);
      writeFileSync(reviewFile, `# ${draft.id}: harvested names left out\n\n${draft.text}\n\nEach was found on only one website and isn't on the seed list, so it isn't accepted yet.\nIf one is a real answer: npm run content:add -- ${draft.id} "Name"\n\n${rows.join('\n')}\n`);
    } else if (existsSync(reviewFile)) {
      rmSync(reviewFile);
    }
    const newHead = head
      // No Lone Pine yet (no answers): keep "auto" so the file still parses.
      .replace(/^lonePine:.*$/m, `lonePine: ${lonePine || 'auto'}`)
      .replace(/^status:\s*\S+/m, `status: ${status}`)
      .replace(/^answers:\s*\[\]\s*$/m, 'answers:');
    const lines = answers.map((a) => {
      const fact = a.fact ? `, fact: { text: ${q(a.fact.text)}, sources: [${a.fact.sources.join(', ')}] }` : '';
      return `  - { id: ${a.id}, canonical: ${q(a.canonical)}, aliases: [${a.aliases.map(q).join(', ')}], sources: [${a.sources.join(', ')}], verification: ${a.verification}, signals: [${a.signals.join(', ')}], note: ${q(a.note ?? '')}${fact} }`;
    });
    writeFileSync(file, `${newHead}${/^answers:\s*$/m.test(newHead) ? '' : 'answers:\n'}${MARKER}\n${lines.join('\n')}\n`);
  }
  return {
    promptId: draft.id,
    sources: reports,
    harvested: answers.length,
    curated: draft.answers.length,
    status,
    lonePine,
    errors: errors.map((e) => `${e.code}: ${e.message}`),
    blockers,
    review,
    accepted: answers.map((a) => a.canonical),
    citationsAdded,
    aliasesAdded,
    lonePineFact,
  };
}
