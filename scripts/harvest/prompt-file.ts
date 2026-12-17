/**
 * Creating prompt files: the next free ID and the YAML template, shared by
 * `content:new` (one prompt, by flags) and `content:import` (many, from a file).
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FAMILY_PREFIX, type Family } from '../../src/schedule/select';

/**
 * The next unused ID for a family: one past the highest in content/prompts/.
 * `reserved` holds IDs handed out earlier in the same batch (nothing is on disk
 * yet in a dry run). An ID that exists in content/ideas/ is skipped, so
 * promoting that idea later can't collide.
 */
export function nextPromptId(contentDir: string, family: Family, reserved: ReadonlySet<string> = new Set()): string {
  const prefix = FAMILY_PREFIX[family];
  const dir = join(contentDir, 'prompts');
  const taken = (id: string) => reserved.has(id) || existsSync(join(dir, `${id}.yaml`)) || existsSync(join(contentDir, 'ideas', `${id}.yaml`));
  const nums = readdirSync(dir).map((f) => new RegExp(`^${prefix}-(\\d{4})\\.yaml$`).exec(f)?.[1]).filter(Boolean).map(Number);
  const reservedNums = [...reserved].map((id) => new RegExp(`^${prefix}-(\\d{4})$`).exec(id)?.[1]).filter(Boolean).map(Number);
  let n = Math.max(0, ...nums, ...reservedNums) + 1;
  while (taken(`${prefix}-${String(n).padStart(4, '0')}`)) n += 1;
  return `${prefix}-${String(n).padStart(4, '0')}`;
}

export interface PromptTemplate {
  id: string;
  text: string;
  family: Family;
  scope?: string;
  slots?: string;
  /** Starter answers, most common first ("Name | nickname | nickname"). */
  seed?: string[];
  notAnswers?: string[];
  curated?: boolean;
  /** An answer's slug, or "auto". */
  lonePine?: string;
  lonePineFact?: string;
  /** Library sources, as `use:` ids. */
  use?: string[];
}

const j = (s: string) => JSON.stringify(s);

/** The prompt file, ready for `content:populate`. With no options it's the plain scaffold `content:new` has always written. */
export function promptYaml(t: PromptTemplate): string {
  const plain = !t.seed?.length && !t.use?.length && !t.curated;
  return `id: ${t.id}
text: ${j(t.text)}
scope: ${j(t.scope ?? 'Past or present both count.')}
family: ${t.family}
shape: ${t.family === 'word' ? 'wordplay' : 'recall'}
slots: [${t.slots ?? '2, 3'}]
status: draft
${t.curated !== undefined ? `curated: ${t.curated}\n` : ''}lonePine: ${t.lonePine ?? 'auto'}
${t.lonePineFact ? `lonePineFact: ${j(t.lonePineFact)}\n` : ''}notAnswers: [${(t.notAnswers ?? []).map(j).join(', ')}]
# Spellings to accept automatically (see docs/CONTENT_GUIDE.md).
aliasRules: { stripSuffixes: [], stripPrefixes: [], person: false, acronyms: false }
# Starter answers, most common first. Their order sets their rarity.
${t.seed?.length ? `seed:\n${t.seed.map((s) => `  - ${j(s)}`).join('\n')}` : 'seed: []'}
${plain ? `# Where to look. Kinds: wikipedia (page + sections), category, sparql, page (url), dictionary.
# Every source needs an entry in sources.yaml for its citation.
` : ''}${t.use?.length ? `harvest:\n${t.use.map((u) => `  - { use: ${u} }`).join('\n')}` : 'harvest: []'}
${plain ? `#  - { source: wiki-example, kind: wikipedia, page: "Dartmouth College", sections: [Campus], pick: links }
#  - { source: dartmouth-example, kind: page, url: "https://home.dartmouth.edu/...", pick: bullets }
` : ''}answers:
`;
}
