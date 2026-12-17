import { resolveHarvest, type LibraryEntry, type Prompt } from '../../src/content/schema';
import { isTrusted, STARTER } from './build';

/**
 * How well a prompt is covered: answers from trusted sources (lists that add
 * answers on their own), answers only the seed list vouches for, and sources
 * that contribute nothing (dead, empty, or untrusted with nothing to confirm).
 */
export function coverage(prompt: Prompt, library: Record<string, LibraryEntry>): { line: string; flags: string[]; fromTrusted: number; seedOnly: number; dead: string[] } {
  const rules = prompt.harvest.map((h) => {
    try {
      return resolveHarvest(h, library);
    } catch {
      return null;
    }
  }).filter((r): r is NonNullable<typeof r> => !!r);
  const trusted = new Set(rules.filter(isTrusted).map((r) => r.source));
  const fromTrusted = prompt.answers.filter((a) => a.sources.some((s) => trusted.has(s))).length;
  const seedOnly = prompt.answers.filter((a) => a.sources.length && a.sources.every((s) => s === STARTER)).length;
  const per = [...new Set(rules.map((r) => r.source))].map((src) => [src, prompt.answers.filter((a) => a.sources.includes(src)).length] as const);
  const dead = per.filter(([, n]) => n === 0).map(([src]) => src);
  const flags: string[] = [];
  const byDesign = prompt.curated === true || !rules.length;
  if (!rules.length && prompt.curated !== true) flags.push('no sources');
  if (dead.length) flags.push(`${dead.length} source${dead.length === 1 ? '' : 's'} add nothing`);
  if (!byDesign && prompt.answers.length && seedOnly / prompt.answers.length > 0.5) flags.push('mostly seed-only');
  const line = `Coverage: ${fromTrusted} from trusted sources, ${seedOnly} seed-only${per.length ? ` · ${per.map(([src, n]) => `${src} ${n}${n === 0 ? '!' : ''}`).join(', ')}` : ''}`;
  return { line, flags, fromTrusted, seedOnly, dead };
}
