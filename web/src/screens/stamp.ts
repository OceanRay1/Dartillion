import { summarize } from '../../../src/engine/scoring';
import { TIERS, TIMEOUT_MESSAGE } from '../../../src/engine/tiers';
import type { Climb } from '../climb';
import { nextAbove, passed } from '../landmarks';
import { h, prefersReducedMotion } from '../ui/dom';
import type { Screen } from './types';

const AUTO_ADVANCE_MS = 3_800;
const COUNT_MS = 1_700;

export function stampScreen(climb: Climb, opts: { autoAdvance: boolean; onNext(): void }): Screen {
  const index = climb.index;
  const result = climb.results[index]!;
  const last = index + 1 >= climb.prompts.length;
  const prompt = climb.prompts[index]!;
  const accepted = result.outcome.kind === 'accepted' ? result.outcome : null;
  const tier = accepted ? TIERS[accepted.tier] : null;

  const n = climb.prompts.length;
  const before = summarize(climb.results.slice(0, index), n).elevationFt;
  const after = summarize(climb.results.slice(0, index + 1), n).elevationFt;
  const gained = after - before;
  const crossed = passed(before, after);
  const upNext = nextAbove(after);

  const next = h('button', { class: 'btn btn--wide', type: 'button' });
  const error = h('p', { class: 'stamp__error', role: 'alert' });
  const meter = h('div', { class: 'stamp__meter', 'aria-hidden': 'true' }, h('i'));
  next.addEventListener('click', () => {
    cancelAuto();
    opts.onNext();
  });

  const badge = h('div', {
    class: `stamp__badge${accepted?.tier === 'lone_pine' ? ' stamp__badge--lone' : ''}`,
    style: `--chip: var(--tier-${accepted?.tier ?? 'timeout'})`,
    'data-tier': accepted?.tier ?? 'timeout',
  },
    h('span', { class: 'stamp__tier' }, tier ? tier.label : 'Out of time'),
    h('span', { class: 'stamp__points' }, accepted ? `+${accepted.points}` : '+0'),
  );

  const counter = h('span', { class: 'stamp__elev-value' }, before.toLocaleString('en-US'));
  const climbLine = h('div', { class: 'stamp__climb', 'aria-hidden': 'true' },
    h('span', { class: 'stamp__elev' }, counter, h('span', { class: 'stamp__elev-unit' }, ' ft')),
    h('span', { class: 'stamp__gain' }, gained > 0 ? `+${gained.toLocaleString('en-US')} ft` : 'holding'),
  );
  const landmark = crossed.length
    ? h('p', { class: 'stamp__landmark' }, h('span', { class: 'stamp__landmark-kicker' }, 'Passed'), crossed[crossed.length - 1]!.label)
    : upNext
      ? h('p', { class: 'stamp__landmark stamp__landmark--next' }, h('span', { class: 'stamp__landmark-kicker' }, 'Next'), `${upNext.label}, ${(upNext.ft - after).toLocaleString('en-US')} ft up`)
      : null;

  const card = h('div', { class: 'frame stamp', 'data-result': accepted ? 'accepted' : 'timeout' },
    h('p', { class: 'stamp__prompt' }, `${index + 1} of ${n}. ${prompt.text}`),
    h('div', { class: 'stamp__row' },
      badge,
      h('div', { class: 'stamp__said' },
        accepted
          ? h('p', { class: 'stamp__answer' }, climb.lastCorrected ? 'Read as ' : 'You said ', h('strong', {}, accepted.canonical))
          : null,
        h('p', { class: 'stamp__line' }, tier ? tier.stamp : TIMEOUT_MESSAGE),
        climb.lastJudged ? h('p', { class: 'stamp__judged' }, 'New answer: not on our list yet, so the trail judge checked it.') : null,
      ),
    ),
    climbLine,
    landmark,
    climb.resumedTimeout ? h('p', { class: 'stamp__note' }, 'You left mid-prompt, so it counted as out of time.') : null,
    next,
    meter,
    error,
  );
  // The tier line sweeps across the mountain at the moose's new height, then the card follows.
  const sweep = h('div', { class: 'sweep', 'aria-hidden': 'true', style: `--chip: var(--tier-${accepted?.tier ?? 'timeout'})` },
    h('span', { class: 'sweep__line' }),
    h('span', { class: 'sweep__label sweep__label--left' }, tier ? tier.label : 'Out of time'),
    h('span', { class: 'sweep__label sweep__label--right' }, `${after.toLocaleString('en-US')} ft`),
    h('span', { class: 'sweep__pop' }, accepted ? `+${accepted.points}` : '+0'),
  );
  const el = h('section', {
    class: 'screen screen--stamp',
    'aria-label': `${tier ? tier.label : 'Out of time'}. Now at ${after.toLocaleString('en-US')} feet.`,
  }, card);
  // On the page itself: a transformed screen would otherwise clip a fixed-position line.
  document.body.append(sweep);

  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelAuto = () => {
    clearTimeout(autoTimer);
    meter.hidden = true;
  };
  if (opts.autoAdvance && !climb.resumedTimeout) {
    meter.style.setProperty('--ms', `${AUTO_ADVANCE_MS}ms`);
    autoTimer = setTimeout(opts.onNext, AUTO_ADVANCE_MS);
  } else {
    meter.hidden = true;
  }
  el.addEventListener('pointerdown', cancelAuto);

  const refresh = () => {
    const busy = climb.busy === 'starting';
    next.disabled = busy;
    next.replaceChildren(busy ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : climb.error ? 'Try again' : last ? 'Reach the summit' : 'Next prompt');
    error.textContent = climb.error ?? '';
    if (climb.error) cancelAuto();
  };
  refresh();

  // The counter climbs alongside the moose.
  const startedAt = performance.now();
  const reduced = prefersReducedMotion();
  let lastShown = -1;
  const frame = () => {
    const f = reduced ? 1 : Math.min(1, (performance.now() - startedAt) / COUNT_MS);
    const eased = f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
    const value = Math.round(before + gained * eased);
    if (value !== lastShown) {
      lastShown = value;
      counter.textContent = value.toLocaleString('en-US');
    }
    // Easing reaches the final number a little early, so check landing every frame.
    if (f >= 1 && card.dataset.landed !== 'true') card.dataset.landed = 'true';
  };

  const destroy = () => {
    cancelAuto();
    sweep.classList.add('sweep--out');
    setTimeout(() => sweep.remove(), 300);
  };
  return { key: `stamp:${index}`, el, refresh, frame, focusTarget: () => next, destroy };
}
