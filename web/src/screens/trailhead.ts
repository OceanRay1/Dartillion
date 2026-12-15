import { TIERS, TIER_IDS } from '../../../src/engine/tiers';
import { h } from '../ui/dom';
import type { Screen } from './types';

export interface TrailheadProps {
  climbNumber: number;
  promptCount: number;
  answerSeconds: number;
  firstVisit: boolean;
  relaxed: boolean;
  persistent: boolean;
  status(): { busy: boolean; error: string | null };
  onStart(): void;
  onHowTo(): void;
  challengeLine: string | null;
}

export function trailheadScreen(props: TrailheadProps): Screen {
  const start = h('button', { class: 'btn btn--wide btn--big', type: 'button' });
  start.addEventListener('click', props.onStart);
  const howto = h('button', { class: 'linkish', type: 'button' }, 'How to play');
  howto.addEventListener('click', props.onHowTo);
  const error = h('p', { class: 'trailhead__error', role: 'alert' });

  const refreshButton = (busy: boolean, message: string | null) => {
    start.disabled = busy;
    start.replaceChildren(busy ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : 'Start today’s climb');
    if (busy) start.setAttribute('aria-label', 'Starting');
    else start.removeAttribute('aria-label');
    error.textContent = message ? `${message} Tap start to try again.` : '';
  };
  const sync = () => {
    const st = props.status();
    refreshButton(st.busy, st.error);
  };
  sync();

  const ladder = h(
    'ol',
    { class: 'mini-ladder', 'aria-label': 'Answer tiers, from common to rare' },
    ...TIER_IDS.map((t) =>
      h('li', { style: `--chip: var(--tier-${t}); --h: ${Math.round((TIERS[t].points / 100) * 100)}%` }, h('span', { class: 'mini-ladder__bar' }), h('span', { class: 'mini-ladder__label' }, TIERS[t].label), h('span', { class: 'mini-ladder__pts' }, String(TIERS[t].points))),
    ),
  );

  const el = h(
    'section',
    { class: 'screen screen--trailhead', 'aria-labelledby': 'trailhead-title' },
    h('div', { class: 'trailhead__hero' },
      h('h1', { class: 'wordmark', id: 'trailhead-title' }, 'DARTILLION'),
      h('p', { class: 'trailhead__kicker' }, 'The daily climb'),
    ),
    h('div', { class: 'frame frame--night trailhead__card' },
      props.challengeLine ? h('p', { class: 'trailhead__challenge' }, props.challengeLine) : null,
      h('p', { class: 'trailhead__pitch' },
        `${props.promptCount} Dartmouth prompts. ${props.answerSeconds} seconds each. Any right answer climbs; rarer answers climb higher.`),
      props.firstVisit ? ladder : null,
      start,
      error,
      h('p', { class: 'trailhead__meta' },
        `Climb #${props.climbNumber}. New climb every midnight Eastern.`,
        props.relaxed ? ' Relaxed timer is on.' : '',
      ),
      h('p', { class: 'trailhead__links' }, howto),
      props.persistent ? null : h('p', { class: 'trailhead__warn' }, 'This browser isn’t saving data, so your streak won’t survive a reload.'),
    ),
  );

  return { key: 'trailhead', el, focusTarget: () => start, refresh: sync };
}
