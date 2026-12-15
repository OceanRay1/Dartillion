import { CLIMB_RANKS, TIERS, type TierId } from '../../../src/engine/tiers';
import type { PromptReveal } from '../../../src/validate/reveal';
import { fmtCountdown } from '../copy';
import { highestReached } from '../landmarks';
import type { ClimbRecord } from '../storage';
import { h } from '../ui/dom';
import type { Screen } from './types';

export interface SummitProps {
  record: ClimbRecord;
  nextResetAt: number;
  revealState(): { loading: boolean; error: string | null; reveals: PromptReveal[] | null };
  onRetryReveal(): void;
  onShare(): void;
  onCopy(): void;
  onSaveImage(): void;
  onStats(): void;
  onNewDay(): void;
  canNativeShare: boolean;
  streak: number;
  challengeLine: string | null;
}

export function summitScreen(props: SummitProps): Screen {
  const { record } = props;
  const rank = CLIMB_RANKS.find((r) => r.id === record.rankId) ?? CLIMB_RANKS[0]!;

  const bars = h('ol', { class: 'profile', 'aria-label': 'Your climb, prompt by prompt' },
    ...record.results.map((r, i) => {
      const tier: TierId | 'timeout' = r.outcome.kind === 'accepted' ? r.outcome.tier : 'timeout';
      const pts = r.outcome.kind === 'accepted' ? r.outcome.points : 0;
      const label = tier === 'timeout' ? 'Out of time' : TIERS[tier].label;
      return h('li', { class: 'profile__col', style: `--chip: var(--tier-${tier}); --h: ${Math.max(6, pts)}%; --i: ${i}` },
        h('span', { class: 'profile__bar' }),
        h('span', { class: 'profile__label' }, h('span', { class: 'sr-only' }, `Prompt ${i + 1}: `), label),
      );
    }),
  );

  const btn = (label: string, cls: string, fn: () => void) => {
    const b = h('button', { class: `btn ${cls}`, type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  };

  const countdown = h('span', { class: 'summit__countdown' }, '--:--:--');
  const newDay = btn('Start today’s climb', 'btn--wide', props.onNewDay);
  newDay.hidden = true;

  const revealList = h('div', { class: 'reveals' });
  const shareButtons = h('div', { class: 'summit__share' },
    props.canNativeShare ? btn('Share', '', props.onShare) : btn('Copy result', '', props.onCopy),
    props.canNativeShare ? btn('Copy', 'btn--parchment', props.onCopy) : null,
    btn('Save image', 'btn--parchment', props.onSaveImage),
  );

  const heading = h('h1', { class: 'summit__elev', id: 'summit-title', tabindex: '-1' },
    record.elevationFt.toLocaleString('en-US'), h('span', { class: 'summit__unit' }, ' ft'));

  const card = h('div', { class: 'frame frame--night summit', 'data-rank': rank.id },
    h('p', { class: 'summit__kicker' }, `Climb #${record.climbNumber}`),
    heading,
    h('p', { class: 'summit__rank' }, rank.label),
    h('p', { class: 'summit__points' }, `${record.total} of ${record.maxPoints} points`, record.relaxed ? ', relaxed timer' : ''),
    bars,
    chips(record, props.streak),
    props.challengeLine ? h('p', { class: 'summit__challenge' }, props.challengeLine) : null,
    shareButtons,
    h('p', { class: 'summit__next' }, 'Next climb in ', countdown),
    newDay,
  );

  const el = h('section', { class: 'screen screen--summit', 'aria-labelledby': 'summit-title' },
    card,
    h('h2', { class: 'reveals__title' }, 'The reveal'),
    revealList,
    h('p', { class: 'summit__footer' }, btn('Your stats', 'btn--quiet', props.onStats)),
  );

  let rendered = false;
  const refresh = () => {
    const st = props.revealState();
    if (st.reveals && !rendered) {
      rendered = true;
      revealList.replaceChildren(...st.reveals.map((rv, i) => revealRow(rv, record.prompts[i]?.text ?? '', i)));
    } else if (!st.reveals) {
      const retry = btn('Try again', 'btn--parchment', props.onRetryReveal);
      revealList.replaceChildren(
        st.loading
          ? h('p', { class: 'reveals__status' }, h('span', { class: 'loader', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), ' Unrolling the trail map…')
          : h('div', { class: 'reveals__status' }, h('p', {}, st.error ?? 'The reveal didn’t load.'), retry),
      );
    }
  };
  refresh();

  let lastSecond = -1;
  const frame = (now: number) => {
    const left = props.nextResetAt - now;
    const s = Math.floor(left / 1000);
    if (s === lastSecond) return;
    lastSecond = s;
    if (left <= 0) {
      countdown.textContent = 'now';
      newDay.hidden = false;
    } else {
      countdown.textContent = fmtCountdown(left);
    }
  };

  return { key: `summit:${record.dateKey}`, el, refresh, frame, focusTarget: () => heading };
}

function chips(record: ClimbRecord, streak: number): HTMLElement {
  const pines = record.results.filter((r) => r.outcome.kind === 'accepted' && r.outcome.tier === 'lone_pine').length;
  const landmark = highestReached(record.elevationFt);
  return h('ul', { class: 'summit__chips' },
    h('li', {}, h('strong', {}, String(Math.max(1, streak))), Math.max(1, streak) === 1 ? ' trail day' : ' trail days in a row'),
    h('li', {}, h('strong', {}, String(pines)), pines === 1 ? ' Lone Pine' : ' Lone Pines'),
    landmark.kind === 'start' ? null : h('li', { class: 'summit__chip-wide' }, 'Reached: ', h('strong', {}, landmark.label)),
  );
}

function revealRow(rv: PromptReveal, text: string, i: number): HTMLElement {
  const yours = rv.yours
    ? h('span', { class: 'tier-chip', 'data-tier': rv.yours.tier, style: `--chip: var(--tier-${rv.yours.tier})` }, TIERS[rv.yours.tier].label)
    : h('span', { class: 'tier-chip', 'data-tier': 'timeout', style: '--chip: var(--tier-timeout); color: var(--snow)' }, 'Out of time');
  const source = rv.lonePine.sources[0];
  return h('article', { class: 'frame reveal' },
    h('p', { class: 'reveal__num' }, String(i + 1)),
    h('h3', { class: 'reveal__prompt' }, text),
    h('p', { class: 'reveal__yours' }, 'You: ', h('strong', {}, rv.yours ? rv.yours.canonical : 'no answer'), ' ', yours),
    h('div', { class: 'reveal__pine', 'data-found': String(rv.lonePine.foundIt) },
      h('p', { class: 'reveal__pine-label' }, rv.lonePine.foundIt ? 'You found the Lone Pine' : 'The Lone Pine'),
      h('p', { class: 'reveal__pine-answer' }, rv.lonePine.canonical, rv.lonePine.detail ? h('span', { class: 'reveal__detail' }, ` ${rv.lonePine.detail}`) : null),
      rv.lonePine.fact ? h('p', { class: 'reveal__fact' }, rv.lonePine.fact) : null,
      source ? h('p', { class: 'reveal__source' }, 'Source: ', h('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer' }, source.title)) : null,
    ),
    rv.rarer.length
      ? h('div', { class: 'reveal__rarer' },
          h('p', { class: 'reveal__rarer-label' }, 'Rarer ones you might have known'),
          h('ul', {}, ...rv.rarer.map((r) => h('li', {}, r.canonical, ' ', h('span', { class: 'tier-chip', 'data-tier': r.tier, style: `--chip: var(--tier-${r.tier})` }, TIERS[r.tier].label)))),
        )
      : null,
  );
}
