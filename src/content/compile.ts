/**
 * Turns linted content into the two runtime bundles. Signals, sources and
 * notes stay behind in the repo; the server bank carries only what a request
 * needs, and the public catalog carries no answers at all.
 */
import { createHash } from 'node:crypto';
import { buildIndex } from '../answers/matcher';
import { matchableAnswers } from './aliases';
import { rejectKeys } from './negatives';
import { TIER_IDS, type TierId } from '../engine/tiers';
import { resolveTier } from '../rarity/rubric';
import { fnv1a } from '../schedule/select';
import type { BankPrompt, PublicCatalog, ServerBank } from '../validate/bank';
import type { ContentBundle, Prompt } from './schema';

const SAMPLES_PER_TIER = 2;

export function contentHash(content: ContentBundle): string {
  const stable = JSON.stringify({
    sources: content.sources,
    aliases: content.aliases ?? [],
    prompts: [...content.prompts].map((p) => p.prompt).sort((a, b) => (a.id < b.id ? -1 : 1)),
    schedule: content.schedule,
  });
  return createHash('sha256').update(stable).digest('hex').slice(0, 16);
}

export function compilePrompt(prompt: Prompt, content: ContentBundle): BankPrompt {
  // Own names plus campus-wide nicknames (content/aliases.yaml), the same set lint checks.
  const { index } = buildIndex(matchableAnswers(prompt, content.aliases ?? []), { fuzzy: prompt.fuzzy });

  const answers: BankPrompt['answers'] = {};
  const byTier = new Map<TierId, Array<{ answerId: string; canonical: string }>>();
  for (const a of prompt.answers) {
    const tier = resolveTier({ signals: a.signals, override: a.override, isLonePine: a.id === prompt.lonePine }).final;
    answers[a.id] = { canonical: a.canonical, ...(a.detail ? { detail: a.detail } : {}), tier, ...(a.featurable ? {} : { hidden: true as const }) };
    if (a.featurable && a.verification === 'verified' && a.id !== prompt.lonePine) {
      const list = byTier.get(tier) ?? [];
      list.push({ answerId: a.id, canonical: a.canonical });
      byTier.set(tier, list);
    }
  }

  const samples: BankPrompt['reveal']['samples'] = {};
  for (const tier of TIER_IDS) {
    const list = byTier.get(tier);
    if (!list?.length) continue;
    // Deterministic but not alphabetical, so reveals don't always show "A" answers.
    samples[tier] = [...list]
      .sort((x, y) => fnv1a(`${prompt.id}:${x.answerId}`) - fnv1a(`${prompt.id}:${y.answerId}`))
      .slice(0, SAMPLES_PER_TIER);
  }

  const lone = prompt.answers.find((a) => a.id === prompt.lonePine);
  const fact = lone?.fact;
  const rejects = rejectKeys(prompt, index);
  return {
    id: prompt.id,
    index,
    answers,
    ...(rejects.length ? { rejects } : {}),
    ...(Object.keys(prompt.roasts ?? {}).length ? { roasts: { ...prompt.roasts } } : {}),
    reveal: {
      lonePine: {
        answerId: prompt.lonePine,
        canonical: lone?.canonical ?? prompt.lonePine,
        ...(lone?.detail ? { detail: lone.detail } : {}),
        fact: fact?.text ?? '',
        sources: (fact?.sources ?? [])
          .map((id) => content.sources[id])
          .filter((s): s is NonNullable<typeof s> => Boolean(s) && s!.reliability !== 'internal')
          .map((s) => ({ title: s.title, url: s.url })),
      },
      samples,
    },
  };
}

export function compileContent(content: ContentBundle): { catalog: PublicCatalog; bank: ServerBank } {
  const hash = contentHash(content);
  const live = content.prompts.map((p) => p.prompt).filter((p) => p.status !== 'retired');

  const catalog: PublicCatalog = { version: 1, contentHash: hash, prompts: {} };
  const bank: ServerBank = {
    version: 1,
    contentHash: hash,
    launch: content.schedule.launch,
    schedule: content.schedule.days.map((d) => ({ date: d.date, prompts: [...d.prompts] })),
    meta: {},
    prompts: {},
  };

  for (const p of live) {
    catalog.prompts[p.id] = { id: p.id, text: p.text, ...(p.scope ? { scope: p.scope } : {}), ...(p.hint ? { hint: p.hint } : {}), family: p.family, shape: p.shape };
    bank.meta[p.id] = { family: p.family, shape: p.shape, slots: [...p.slots], status: p.status };
    bank.prompts[p.id] = compilePrompt(p, content);
  }
  return { catalog, bank };
}
