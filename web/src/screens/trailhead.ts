import { TIERS, TIER_IDS } from '../../../src/engine/tiers';
import { fmtCountdown } from '../copy';
import { h, prefersReducedMotion } from '../ui/dom';
import type { Screen } from './types';

export interface TrailheadProps {
  climbNumber: number;
  promptCount: number;
  answerSeconds: number;
  firstVisit: boolean;
  relaxed: boolean;
  persistent: boolean;
  streak: number;
  nextResetAt: number;
  status(): { busy: boolean; error: string | null };
  onStart(): void;
  onHowTo(): void;
  onStats(): void;
  challengeLine: string | null;
}

/** How long the big sign takes to fly into the corner when the climb starts. */
export const TITLE_LEAVE_MS = 900;

/**
 * The title screen: the moonlit summit behind a big trailhead sign. On start,
 * the sign flies into the top bar's plaque while the camera pans down the
 * mountain to the Lodj.
 */
export function trailheadScreen(props: TrailheadProps): Screen {
  const start = h('button', { class: 'btn btn--cta', type: 'button' });
  start.addEventListener('click', props.onStart);
  const tab = (label: string, fn: () => void) => {
    const b = h('button', { class: 'btn btn--plank', type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  };
  const error = h('p', { class: 'trailhead__error', role: 'alert' });
  const countdown = h('b', {}, '--:--:--');

  const sync = () => {
    const st = props.status();
    start.disabled = st.busy;
    start.replaceChildren(
      st.busy ? h('span', { class: 'loader loader--inline', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : 'Start today’s climb',
      st.busy ? '' : h('kbd', { 'aria-hidden': 'true' }, 'Enter'),
    );
    if (st.busy) start.setAttribute('aria-label', 'Starting');
    else start.removeAttribute('aria-label');
    error.textContent = st.error ? `${st.error} Press start to try again.` : '';
  };
  sync();

  const ladder = h('ol', { class: 'mini-ladder', 'aria-label': 'Answer tiers, from common to rare' },
    ...TIER_IDS.map((t) => h('li', { style: `--chip: var(--tier-${t})` }, h('span', { class: 'mini-ladder__label' }, TIERS[t].label), h('span', { class: 'mini-ladder__pts' }, `+${TIERS[t].points}`))),
  );
  const sign = h('div', { class: 'title-sign wood' },
    h('h1', { class: 'wordmark', id: 'trailhead-title' }, 'Dartillion'),
    h('p', { class: 'title-sign__sub' }, 'Moosilauke summit, 4,802 ft'),
  );
  const days = Math.max(1, props.streak);
  const el = h('section', { class: 'screen screen--trailhead', 'aria-labelledby': 'trailhead-title', 'data-leave-ms': String(TITLE_LEAVE_MS) },
    sign,
    h('div', { class: 'title-body' },
      props.challengeLine ? h('p', { class: 'trailhead__challenge' }, props.challengeLine) : null,
      h('p', { class: 'title-tagline' }, `${props.promptCount} Dartmouth prompts. ${props.answerSeconds} seconds each. Rarer answers climb higher.`),
      props.firstVisit ? ladder : null,
      start,
      error,
      h('div', { class: 'title-tabs' }, tab('How to play', props.onHowTo), tab('Your stats', props.onStats)),
      h('p', { class: 'title-plank wood' },
        h('span', {}, 'Climb ', h('b', {}, String(props.climbNumber))),
        h('span', {}, 'Streak ', h('b', {}, `${days} ${days === 1 ? 'day' : 'days'}`)),
        h('span', {}, 'New climb in ', countdown),
      ),
      h('p', { class: 'trailhead__meta' }, 'A new climb every midnight, Hanover time.', props.relaxed ? ' Relaxed timer is on.' : ''),
      props.persistent ? null : h('p', { class: 'trailhead__warn' }, 'This browser isn’t saving data, so your streak won’t survive a reload.'),
    ),
  );

  let lastSecond = -1;
  const frame = (now: number) => {
    const s = Math.floor((props.nextResetAt - Date.now()) / 1000);
    if (s === lastSecond) return;
    lastSecond = s;
    countdown.textContent = fmtCountdown(Math.max(0, s) * 1000);
    void now;
  };

  /** The big sign flies to where the top bar's plaque sits; the plaque fades in as it lands. */
  const destroy = () => {
    const mark = document.querySelector<HTMLElement>('.topbar__mark');
    if (!mark || prefersReducedMotion()) return;
    const a = sign.getBoundingClientRect();
    const b = mark.getBoundingClientRect();
    if (!a.width || !b.width) return;
    sign.style.transformOrigin = '0 0';
    sign.style.transition = `transform ${TITLE_LEAVE_MS}ms cubic-bezier(.65, 0, .25, 1), opacity 200ms ${TITLE_LEAVE_MS - 200}ms`;
    sign.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width})`;
    sign.style.opacity = '0';
  };

  return { key: 'trailhead', el, focusTarget: () => start, refresh: sync, frame, destroy };
}
