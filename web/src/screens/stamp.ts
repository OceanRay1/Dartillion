import { elevationFt, maxPointsFor, summarize } from '../../../src/engine/scoring';
import { GAME_CONFIG } from '../../../src/engine/config';
import { TIERS, TIER_IDS, type TierId } from '../../../src/engine/tiers';
import type { Climb } from '../climb';
import { tierLine, timeoutLine } from '../copy';
import type { Effects } from '../effects';
import { nextAbove, passed } from '../landmarks';
import { h, prefersReducedMotion } from '../ui/dom';
import { tierIcon } from '../ui/tier-icons';
import type { Screen } from './types';

/** After landing, how long the card stays before moving on by itself. Any tap or key cancels it. */
const AUTO_ADVANCE_MS = 6500;
/** Matches the scene's climb, so the counter and the moose arrive together. */
const COUNT_MS = 1700;
const TIER_GLOW: Record<TierId, string> = {
  prospie: '#c9d4cc', tour_guide: '#e6c88e', trippee: '#8fe0a6', uga: '#6fe3d6', croo: '#c2a8ff', lone_pine: '#ffd24a',
};

interface GuideRow { ft: number; label: string; color: string; hit: boolean; el: HTMLElement; passed: boolean }

/**
 * Where each tier would have landed from here, as the engine scores it. Tiers
 * that would overshoot the summit merge into one summit line, so no guide or
 * label ever reads higher than 4,802 ft.
 */
export function tierGuides(totalBefore: number, promptCount: number, hit: TierId | null): Array<{ ft: number; label: string; color: string; hit: boolean; tier: TierId | 'summit' }> {
  const max = maxPointsFor(promptCount);
  const out: Array<{ ft: number; label: string; color: string; hit: boolean; tier: TierId | 'summit' }> = [];
  let summitHit: boolean | null = null;
  for (const id of TIER_IDS) {
    const ft = elevationFt(totalBefore + TIERS[id].points, max);
    if (ft >= GAME_CONFIG.summitFt) {
      summitHit = (summitHit ?? false) || id === hit;
      continue;
    }
    out.push({ ft, label: `+${TIERS[id].points} ${TIERS[id].label}`, color: TIER_GLOW[id], hit: id === hit, tier: id });
  }
  if (summitHit !== null) out.push({ ft: GAME_CONFIG.summitFt, label: 'Summit', color: TIER_GLOW.lone_pine, hit: summitHit, tier: 'summit' });
  return out;
}

/**
 * After an answer: the prompt sign is gone, tier lines cross the screen, the
 * moose climbs, and a parchment register tag drops in with the result.
 */
export function stampScreen(climb: Climb, opts: { autoAdvance: boolean; onNext(): void; fx: Effects }): Screen {
  const { fx } = opts;
  const index = climb.index;
  const result = climb.results[index]!;
  const last = index + 1 >= climb.prompts.length;
  const prompt = climb.prompts[index]!;
  const accepted = result.outcome.kind === 'accepted' ? result.outcome : null;
  const tier = accepted ? TIERS[accepted.tier] : null;
  const tierId: TierId | 'timeout' = accepted?.tier ?? 'timeout';

  const n = climb.prompts.length;
  const beforeSummary = summarize(climb.results.slice(0, index), n);
  const before = beforeSummary.elevationFt;
  const after = summarize(climb.results.slice(0, index + 1), n).elevationFt;
  const gained = after - before;
  const crossed = passed(before, after);
  const upNext = nextAbove(after);
  const reduced = prefersReducedMotion();
  const line = accepted ? climb.lastRoast ?? tierLine(accepted.tier, `${prompt.id}:${accepted.answerId}`) : timeoutLine(prompt.id);

  // ---------- The register tag ----------
  const counter = h('span', { class: 'stamp__elev-value' }, before.toLocaleString('en-US'));
  const badge = h('div', { class: 'stamp__badge', 'data-tier': tierId, style: `--chip: var(--tier-${tierId})` },
    h('span', { class: 'stamp__tier' }, tier ? tier.label : 'Out of time'),
  );
  const landmark = crossed.length
    ? h('p', { class: 'stamp__landmark' }, h('span', { class: 'stamp__landmark-kicker' }, 'Passed'), ' ', crossed[crossed.length - 1]!.label)
    : upNext
      ? h('p', { class: 'stamp__landmark stamp__landmark--next' }, h('span', { class: 'stamp__landmark-kicker' }, 'Next'), ' ', `${upNext.label}, ${(upNext.ft - after).toLocaleString('en-US')} ft up`)
      : null;
  const error = h('p', { class: 'stamp__error', role: 'alert' });
  const card = h('div', { class: 'frame stamp', 'data-result': accepted ? 'accepted' : 'timeout', 'data-landed': 'false' },
    tierIcon(tierId),
    badge,
    h('div', { class: 'stamp__deltas' },
      h('span', { class: 'stamp__points' }, accepted ? `+${accepted.points} pts` : '+0 pts'),
      h('span', { class: 'stamp__gain' }, gained > 0 ? `+${gained.toLocaleString('en-US')} ft` : 'Holding'),
      h('span', { class: 'stamp__elev' }, counter, ' ft'),
    ),
    accepted ? h('p', { class: 'stamp__answer' }, climb.lastCorrected ? 'Read as ' : 'You said ', h('strong', {}, accepted.canonical)) : null,
    h('p', { class: 'stamp__line' }, line),
    climb.lastJudged ? h('p', { class: 'stamp__judged' }, 'New answer: not on our list yet, so the trail judge checked it.') : null,
    landmark,
    climb.resumedTimeout ? h('p', { class: 'stamp__note' }, 'You left mid-prompt, so it counted as out of time.') : null,
    error,
  );

  // ---------- Overlays that follow the scene ----------
  const meter = h('span', { class: 'stamp__meter', 'aria-hidden': 'true' });
  const next = h('button', { class: 'btn stamp__next', type: 'button' });
  const pts = h('span', { class: 'climb-chip climb-chip--pts', style: `--c: ${accepted ? TIER_GLOW[accepted.tier] : '#9aa39d'}` }, accepted ? `+${accepted.points}` : '+0');
  const said = accepted ? h('span', { class: 'climb-chip climb-chip--said' }, `“${accepted.canonical}”`) : null;
  const beam = h('span', { class: 'stamp__beam', 'aria-hidden': 'true' });
  const guideBox = h('div', { class: 'guides', 'aria-hidden': 'true' });
  const rows: GuideRow[] = accepted
    ? tierGuides(beforeSummary.total, n, accepted.tier).map((g) => {
        const el = h('span', { class: 'guide', style: `--c: ${g.color}` }, g.label);
        guideBox.append(el);
        return { ...g, el, passed: before >= g.ft };
      })
    : [];
  fx.setGuides(rows.length ? rows.map((r) => ({ ft: r.ft, color: r.color, hit: r.hit })) : null);

  const el = h('section', {
    class: 'screen screen--stamp',
    'aria-label': `${tier ? tier.label : 'Out of time'}. Now at ${after.toLocaleString('en-US')} feet.`,
  }, guideBox, beam, said, pts, card, next, meter);
  next.append(h('span', { class: 'stamp__next-label' }), h('kbd', { 'aria-hidden': 'true' }, 'Enter'));
  next.addEventListener('click', () => {
    cancelAuto();
    opts.onNext();
  });

  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  let landedAt = 0;
  const cancelAuto = () => {
    clearTimeout(autoTimer);
    autoTimer = undefined;
    meter.hidden = true;
  };
  const onAnyInput = () => cancelAuto();
  document.addEventListener('pointerdown', onAnyInput, true);
  document.addEventListener('keydown', onAnyInput, true);

  const land = () => {
    if (card.dataset.landed === 'true') return;
    card.dataset.landed = 'true';
    el.dataset.landed = 'true';
    landedAt = performance.now();
    for (const r of rows) r.el.classList.toggle('guide--hit', r.hit);
    fx.setGuides(rows.length ? rows.map((r) => ({ ft: r.ft, color: r.color, hit: r.hit })) : null);
    setTimeout(() => fx.stamp(), reduced ? 0 : 520);
    if (opts.autoAdvance && !climb.resumedTimeout && !climb.error) {
      meter.hidden = false;
      meter.style.setProperty('--ms', `${AUTO_ADVANCE_MS}ms`);
      autoTimer = setTimeout(opts.onNext, AUTO_ADVANCE_MS);
    }
  };
  meter.hidden = true;
  if (!accepted) land();

  const refresh = () => {
    const busy = climb.busy === 'starting';
    next.disabled = busy;
    const label = next.querySelector('.stamp__next-label')!;
    label.replaceChildren(busy ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : climb.error ? 'Try again' : last ? 'Reach the summit' : 'Next prompt');
    error.textContent = climb.error ?? '';
    if (climb.error) cancelAuto();
  };
  refresh();

  // Follow the moose: chips above and below it, the beam from the card down to it, the Next sign under it.
  const unsubscribe = fx.onFrame((view) => {
    const x = Math.round(view.mooseX);
    pts.style.transform = `translate(${x}px, ${Math.round(view.mooseTop - 10)}px) translate(-50%, -100%)`;
    said?.style.setProperty('transform', `translate(${x}px, ${Math.round(view.mooseFeet + 8)}px) translate(-50%, 0)`);
    next.style.transform = `translate(${x}px, ${Math.round(view.mooseFeet + 42)}px) translate(-50%, 0)`;
    meter.style.transform = next.style.transform;
    const cardBottom = card.getBoundingClientRect().bottom;
    beam.style.transform = `translate(${x}px, ${Math.round(cardBottom)}px)`;
    beam.style.height = `${Math.max(0, Math.round(view.mooseTop - 12 - cardBottom))}px`;
    rows.forEach((r, i) => {
      r.el.style.transform = `translateY(${Math.round(view.yForFt(r.ft))}px) translateY(-50%)`;
      if (!r.passed && view.ft >= r.ft) {
        r.passed = true;
        r.el.classList.add('guide--passed');
        fx.guide(i);
      }
    });
  });

  // The counter climbs alongside the moose, then the tag lands.
  const startedAt = performance.now();
  let lastShown = -1;
  const frame = () => {
    const f = reduced ? 1 : Math.min(1, (performance.now() - startedAt) / COUNT_MS);
    const eased = f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
    const value = Math.round(before + gained * eased);
    if (value !== lastShown) {
      lastShown = value;
      counter.textContent = value.toLocaleString('en-US');
    }
    if (f >= 1) land();
    if (landedAt && !meter.hidden) meter.style.setProperty('--done', String(Math.min(1, (performance.now() - landedAt) / AUTO_ADVANCE_MS)));
  };

  const destroy = () => {
    cancelAuto();
    unsubscribe();
    document.removeEventListener('pointerdown', onAnyInput, true);
    document.removeEventListener('keydown', onAnyInput, true);
    fx.setGuides(null);
  };
  return { key: `stamp:${index}`, el, refresh, frame, focusTarget: () => next, destroy };
}
