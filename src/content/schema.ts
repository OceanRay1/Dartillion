/**
 * The content model. Prompts are YAML files in content/prompts; sources and
 * the schedule live beside them. Every answer documents two separate things:
 * why it's valid (sources) and why it has its tier (signals).
 */
import { z } from 'zod';
import { SIGNAL_IDS, type SignalId } from '../rarity/rubric';
import { FAMILIES, SHAPES, STATUSES } from '../schedule/select';

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const scoredTier = z.enum(['prospie', 'tour_guide', 'trippee', 'uga', 'croo']);
const signal = z.enum(SIGNAL_IDS as [SignalId, ...SignalId[]]);

export const RELIABILITY = ['primary', 'student_press', 'secondary', 'tertiary', 'internal'] as const;

export const SourceSchema = z
  .object({
    title: z.string().min(3),
    publisher: z.string().min(2),
    url: z.string().url(),
    accessed: dateKey,
    /**
     * primary: Dartmouth or government sources. student_press: The Dartmouth
     * and similar. secondary: established outside publications. tertiary:
     * wikis and list sites, never enough on their own. internal: checks the
     * pipeline itself performs, such as the letter checker.
     */
    reliability: z.enum(RELIABILITY),
  })
  .strict();

export const SourcesFileSchema = z.record(slug, SourceSchema);

export const FactSchema = z
  .object({
    text: z.string().min(10).max(220),
    sources: z.array(slug).min(1),
  })
  .strict();

export const AnswerSchema = z
  .object({
    id: slug,
    canonical: z.string().min(1),
    /** Optional context shown in the reveal, like a class year. */
    detail: z.string().optional(),
    aliases: z.array(z.string().min(1)).default([]),
    sources: z.array(slug).default([]),
    signals: z.array(signal).min(1, 'every answer needs at least one rarity signal'),
    note: z.string().optional(),
    verification: z.enum(['verified', 'needs_check', 'disputed']).default('verified'),
    /** False keeps an answer valid but out of reveals and Lone Pine selection. */
    featurable: z.boolean().default(true),
    exactOnly: z.boolean().default(false),
    override: z.object({ tier: scoredTier, reason: z.string().min(15) }).strict().optional(),
    fact: FactSchema.optional(),
  })
  .strict();

/** Where `npm run content:populate` looks for answers. All keyless and public. */
export const HarvestSchema = z
  .object({
    /** Citation: an id in sources.yaml. */
    source: slug,
    kind: z.enum(['wikipedia', 'category', 'sparql', 'page', 'dictionary']),
    /** wikipedia: article title. */
    page: z.string().optional(),
    /** wikipedia: headings to read (substring match, subsections included). Omit for the whole article. */
    sections: z.array(z.string()).optional(),
    /** page: any public URL. */
    url: z.string().url().optional(),
    /** Only read between these two phrases. */
    between: z.tuple([z.string(), z.string()]).optional(),
    /** What counts as a name on the page. */
    pick: z.enum(['links', 'bullets', 'headings', 'bold', 'lines', 'cells', 'table']).default('bullets'),
    /** Regex with a named group (?<name>...) instead of `pick`. */
    pattern: z.string().optional(),
    category: z.string().optional(),
    depth: z.number().int().min(0).max(2).default(0),
    /** sparql: must return ?label (or ?itemLabel). */
    query: z.string().optional(),
    contains: z.string().optional(),
    startsWith: z.string().optional(),
    endsWith: z.string().optional(),
    /** Keep only names matching this regex / drop names matching this regex (case-insensitive). */
    keep: z.string().optional(),
    drop: z.string().optional(),
    exclude: z.array(z.string()).default([]),
    maxWords: z.number().int().min(1).default(6),
    /** Keep only the part before one of these (e.g. "Name – description"). */
    splitOn: z.array(z.string()).default([' – ', ' — ', ' - ', ': ']),
    /**
     * Every name this source yields is an answer on its own (a clean list).
     * Default: true for sparql, category, dictionary and Wikipedia tables or
     * bullet lists; false for links, bold text and web pages, whose names need
     * a seed match or a second, independent website to count.
     */
    trust: z.boolean().optional(),
    /**
     * Same as `trust` (either name works; `trusted` wins if both are set).
     * Official *.dartmouth.edu pages default to trusted when the rule cuts out
     * one part of the page (`between` or `pattern`); a whole page, or one only
     * filtered with `keep`, stays untrusted: most of a page is site navigation.
     */
    trusted: z.boolean().optional(),
    /**
     * category: also require membership in each of these categories. A name
     * counts only if it is in every one, e.g. "Collegiate a cappella groups"
     * ∩ "Dartmouth College student organizations".
     */
    intersect: z.array(z.string()).optional(),
    /** Why discovery picked this rule (written by content:new; informational). */
    found: z.string().optional(),
    /**
     * Also collect other names for each answer: Wikipedia redirects (the pages
     * that point at an article) and Wikidata alternative labels. Applies to
     * wikipedia, category and sparql sources. On by default for library
     * sources, off for rules written inline in a prompt; set it either way.
     */
    aliases: z.boolean().optional(),
  })
  .strict();

/**
 * A harvest rule from the shared library (content/harvest-library.yaml),
 * with optional per-prompt overrides: { use: dartmouth-buildings, keep: "Hall" }.
 */
export const HarvestRefSchema = HarvestSchema.partial().extend({ use: slug }).strict();
export type HarvestRef = z.infer<typeof HarvestRefSchema>;

/** One library entry: a harvest rule plus what it covers, for people choosing sources. */
export const LibraryEntrySchema = HarvestSchema.partial({ source: true })
  .extend({
    /** One line: what names this source yields. */
    about: z.string().min(8),
    /** Words to find it by: "dining", "buildings", "alumni". */
    topics: z.array(z.string()).min(1),
    /**
     * How to cite this source. Copied into sources.yaml the first time a
     * prompt uses it, if it isn't there yet. Without it, a citation is worked
     * out from the rule (Wikipedia page, category, Wikidata, or the page URL).
     */
    citation: SourceSchema.omit({ accessed: true }).optional(),
  })
  .strict();
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;
export const LibraryFileSchema = z.record(slug, LibraryEntrySchema);

/** Source kinds that have other names to collect. */
export const ALIAS_KINDS: ReadonlySet<string> = new Set(['wikipedia', 'category', 'sparql']);

const OVERRIDE_DEFAULTS = new Set(['pick', 'depth', 'exclude', 'maxWords', 'splitOn']);

/** A library reference → a full harvest rule. Explicit overrides win; the source id defaults to the entry id. */
export function resolveHarvest(h: Harvest | HarvestRef, library: Record<string, LibraryEntry>): Harvest {
  if (!('use' in h) || !h.use) return h as Harvest;
  const entry = library[h.use];
  if (!entry) throw new Error(`harvest uses "${h.use}", which isn't in content/harvest-library.yaml`);
  const { about: _a, topics: _t, citation: _c, ...rule } = entry;
  const { use, ...overrides } = h;
  // Only fields written in the prompt override; schema defaults on the ref don't.
  const written = Object.fromEntries(Object.entries(overrides).filter(([k, v]) => v !== undefined && !(OVERRIDE_DEFAULTS.has(k) && v === undefined)));
  const kind = (written.kind ?? rule.kind) as Harvest['kind'] | undefined;
  // Library sources collect aliases by default (unless the entry or prompt says otherwise).
  const aliasDefault = rule.aliases === undefined && written.aliases === undefined && kind !== undefined && ALIAS_KINDS.has(kind);
  return HarvestSchema.parse({ source: use, ...(aliasDefault ? { aliases: true } : {}), ...rule, ...written });
}

export const AliasRulesSchema = z
  .object({
    /** Also accept the name without these endings: [" Hall", " House"]. */
    stripSuffixes: z.array(z.string()).default([]),
    /** Also accept the name without these beginnings: ["Dartmouth ", "Mount "]. */
    stripPrefixes: z.array(z.string()).default([]),
    /** People: middle names dropped, Tim/Timothy-style nicknames. */
    person: z.boolean().default(false),
    /** Also accept initials of 3+ word names ("Dartmouth Outing Club" → DOC). */
    acronyms: z.boolean().default(false),
  })
  .strict();

export const PromptSchema = z
  .object({
    id: z.string().regex(/^[A-Z]+-\d{4}$/, 'like LIFE-0001'),
    text: z.string().min(8),
    scope: z.string().optional(),
    /** One short line shown under the prompt, eight words at most. The full scope stays one tap away. */
    hint: z.string().min(3).max(64).optional(),
    /**
     * Reveal lines for specific answers, keyed by answer id. They live above the
     * harvest marker, so repopulating never loses them. Roast the player, never
     * the answer's community: cultural events get the plain tier line.
     */
    roasts: z.record(slug, z.string().min(4).max(90)).default({}),
    family: z.enum(FAMILIES),
    shape: z.enum(SHAPES),
    slots: z.array(z.number().int().min(1).max(5)).min(1),
    status: z.enum(STATUSES),
    rarityBasis: z.enum(['estimated', 'blended', 'empirical']).default('estimated'),
    lonePine: slug,
    /** Hand-written fact for an automatically chosen Lone Pine (shown in the reveal). */
    lonePineFact: z.string().min(10).max(220).optional(),
    reviewers: z.array(z.string()).default([]),
    /** Typo tolerance for the whole prompt. Wordplay prompts turn it off. */
    fuzzy: z.boolean().default(true),
    /** Wordplay: every answer must be spellable from these letters. */
    letters: z.string().regex(/^[a-z]+$/).optional(),
    minLength: z.number().int().min(1).optional(),
    /**
     * A hand- or AI-written seed list for something Wikipedia has no page for
     * (clubs, a cappella, classes, traditions). Lint then skips the
     * "seed answers no other source backs up" warning, since there is no
     * other source to find them in. Every other check still runs: not-answers,
     * duplicates, alias collisions, traps, pool size. `harvest: []` has the same effect.
     */
    curated: z.boolean().optional(),
    /** Inputs that must never be accepted. */
    notAnswers: z.array(z.string()).default([]),
    /**
     * Accept campus-wide nicknames from content/aliases.yaml. Default: on,
     * except prompts that are about names themselves (former names, "named
     * after", acronyms, nicknames, spellings), where a nickname is a
     * different answer, or no answer at all.
     */
    campusAliases: z.boolean().optional(),
    /** Real typos that must match a specific answer. */
    typoTests: z.record(z.string(), slug).default({}),
    notes: z.string().optional(),
    /** Sources for `npm run content:populate`. */
    harvest: z.array(z.union([HarvestSchema, HarvestRefSchema])).default([]),
    /** Starter answers, most common first; their order sets their rarity. */
    seed: z.array(z.string().min(1)).default([]),
    aliasRules: AliasRulesSchema.default({ stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }),
    answers: z.array(AnswerSchema).min(1),
  })
  .strict();

/**
 * content/aliases.yaml: names that mean the same thing anywhere on campus.
 * An answer called any one of `names` also accepts the others, in every
 * prompt, unless that would clash with another answer or a not-answer.
 */
export const AliasGroupSchema = z
  .object({
    names: z.array(z.string().min(1)).min(2),
    /** Only in prompts of these families (default: all). */
    families: z.array(z.enum(FAMILIES)).optional(),
    note: z.string().optional(),
  })
  .strict();
export type AliasGroup = z.infer<typeof AliasGroupSchema>;
export const AliasFileSchema = z.array(AliasGroupSchema);

export type Harvest = z.infer<typeof HarvestSchema>;
export type AliasRules = z.infer<typeof AliasRulesSchema>;

export const ScheduleSchema = z
  .object({
    launch: dateKey,
    days: z.array(z.object({ date: dateKey, prompts: z.array(z.string()).min(1) }).strict()).default([]),
  })
  .strict();

export type Source = z.infer<typeof SourceSchema>;
export type Fact = z.infer<typeof FactSchema>;
export type Answer = z.infer<typeof AnswerSchema>;
export type Prompt = z.infer<typeof PromptSchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;

export interface ContentBundle {
  sources: Record<string, Source>;
  /** Shared harvest rules (content/harvest-library.yaml). */
  library?: Record<string, LibraryEntry>;
  /** Campus-wide nicknames (content/aliases.yaml). */
  aliases?: AliasGroup[];
  prompts: Array<{ file: string; prompt: Prompt }>;
  schedule: Schedule;
}
