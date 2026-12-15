import { TIERS, TIMEOUT_MESSAGE } from '../../../src/engine/tiers';
import type { Climb } from '../climb';
import { h } from '../ui/dom';
import type { Screen } from './types';

const AUTO_ADVANCE_MS = 3_200;

export function stampScreen(climb: Climb, opts: { autoAdvance: boolean; onNext(): void }): Screen {
  const index = climb.index;
  const result = climb.results[index]!;
  const last = index + 1 >= climb.prompts.length;
  const prompt = climb.prompts[index]!;
  const accepted = result.outcome.kind === 'accepted' ? result.outcome : null;
  const tier = accepted ? TIERS[accepted.tier] : null;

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

  const card = h('div', { class: 'frame stamp', 'data-result': accepted ? 'accepted' : 'timeout' },
    h('p', { class: 'stamp__prompt' }, `${index + 1} of ${climb.prompts.length}. ${prompt.text}`),
    badge,
    accepted
      ? h('p', { class: 'stamp__answer' }, climb.lastCorrected ? 'Read as ' : 'You said ', h('strong', {}, accepted.canonical))
      : null,
    h('p', { class: 'stamp__line' }, tier ? tier.stamp : TIMEOUT_MESSAGE),
    climb.resumedTimeout ? h('p', { class: 'stamp__note' }, 'You left mid-prompt, so it counted as out of time.') : null,
    next,
    meter,
    error,
  );
  const el = h('section', { class: 'screen screen--stamp', 'aria-live': 'polite' }, card);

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
  // Any key or pointer interaction means the player is in control.
  el.addEventListener('pointerdown', cancelAuto);

  const refresh = () => {
    const busy = climb.busy === 'starting';
    next.disabled = busy;
    next.replaceChildren(busy ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : climb.error ? 'Try again' : last ? 'Reach the summit' : 'Next prompt');
    error.textContent = climb.error ?? '';
    if (climb.error) cancelAuto();
  };
  refresh();

  return { key: `stamp:${index}`, el, refresh, focusTarget: () => next, destroy: cancelAuto };
}
