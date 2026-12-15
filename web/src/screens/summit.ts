import { CLIMB_RANKS, TIERS, type TierId } from '../../../src/engine/tiers';
import type { PromptReveal } from '../../../src/validate/reveal';
import type { PromptResult } from '../../../src/engine/types';
import type { AnswerBankView, Distribution } from '../../../server/protocol';
import { elevationFt } from '../../../src/engine/scoring';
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
  /** Today's histogram and answer banks, once the reveal has them. */
  extras(): { banks?: AnswerBankView[]; distribution?: Distribution } | null;
  onAnswers(promptIndex: number): void;
}

export function summitScreen(props: SummitProps): Screen {
  const { record } = props;
  const rank = CLIMB_RANKS.find((r) => r.id === record.rankId) ?? CLIMB_RANKS[0]!;

  // Climb log: one pin per answer, higher = rarer. Tap a pin for that prompt's whole answer bank.
  const log = h('ol', { class: 'climblog', 'aria-label': 'Your climb, prompt by prompt. Higher is rarer.' },
    ...record.results.map((r, i) => {
      const tier: TierId | 'timeout' = r.outcome.kind === 'accepted' ? r.outcome.tier : 'timeout';
      const pts = r.outcome.kind === 'accepted' ? r.outcome.points : 0;
      const label = tier === 'timeout' ? 'Out of time' : TIERS[tier].label;
      const answer = r.outcome.kind === 'accepted' ? r.outcome.canonical : '—';
      const pin = h('button', { class: 'climblog__pin', type: 'button', style: `--chip: var(--tier-${tier}); --h: ${Math.max(4, pts)}; --i: ${i}`, 'aria-label': `Prompt ${i + 1}: ${label}, ${answer}. See every answer.` },
        h('span', { class: 'climblog__rope' }),
        h('span', { class: 'climblog__flag' }, `+${pts}`),
        h('span', { class: 'climblog__name' }, answer),
        h('span', { class: 'climblog__tier' }, label),
      );
      pin.addEventListener('click', () => props.onAnswers(i));
      return h('li', { class: 'climblog__col' }, pin);
    }),
  );
  const histogram = h('div', { class: 'hist', hidden: true });
  const rankLine = h('p', { class: 'summit__top' });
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
    h('div', { class: 'summit__head' },
      h('div', {},
        h('p', { class: 'summit__kicker' }, `Climb #${record.climbNumber}`),
        heading,
        h('p', { class: 'summit__points' }, `${record.total} of ${record.maxPoints} points`, record.relaxed ? ', relaxed timer' : ''),
      ),
      h('div', { class: 'summit__badge' },
        h('p', { class: 'summit__rank' }, rank.label),
        rankLine,
      ),
    ),
    histogram,
    h('p', { class: 'climblog__title' }, 'Climb log', h('span', {}, ' · higher = rarer · tap one to see every answer')),
    log,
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
  let histDone = false;
  const refresh = () => {
    const x = props.extras();
    if (x?.distribution && !histDone) {
      histDone = true;
      renderHistogram(histogram, x.distribution, record.elevationFt);
      rankLine.textContent = `Top ${Math.max(1, 100 - x.distribution.percentile)}% today`;
    }
    const st = props.revealState();
    if (st.reveals && !rendered) {
      rendered = true;
      revealList.replaceChildren(...st.reveals.map((rv, i) => revealRow(rv, record.prompts[i]?.text ?? '', i, () => props.onAnswers(i))));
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

function revealRow(rv: PromptReveal, text: string, i: number, onAnswers: () => void): HTMLElement {
  const yours = rv.yours
    ? h('span', { class: 'tier-chip', 'data-tier': rv.yours.tier, style: `--chip: var(--tier-${rv.yours.tier})` }, TIERS[rv.yours.tier].label)
    : h('span', { class: 'tier-chip', 'data-tier': 'timeout', style: '--chip: var(--tier-timeout); color: var(--snow)' }, 'Out of time');
  const source = rv.lonePine.sources[0];
  const all = h('button', { class: 'btn btn--quiet reveal__all', type: 'button' }, 'See every answer');
  all.addEventListener('click', onAnswers);
  return h('article', { class: 'frame reveal' },
    all,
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

/** Today's players as a pixel bar chart, with the player's bar marked. */
function renderHistogram(el: HTMLElement, d: Distribution, youFt: number): void {
  const peak = Math.max(...d.bins, 1);
  const youBin = Math.min(d.bins.length - 1, Math.floor(d.points / d.binSize));
  const bars = h('div', { class: 'hist__bars', role: 'img', 'aria-label': `Higher than ${d.percentile}% of today’s climbers.` },
    ...d.bins.map((v, i) => h('span', { class: `hist__bar${i === youBin ? ' hist__bar--you' : ''}`, style: `--h: ${Math.max(2, (v / peak) * 100)}%; --i: ${i}` },
      i === youBin ? h('span', { class: 'hist__you' }, 'You') : null)),
  );
  const max = elevationFt(d.max, d.max);
  el.hidden = false;
  el.replaceChildren(
    bars,
    h('div', { class: 'hist__axis', 'aria-hidden': 'true' }, h('span', {}, '0'), h('span', {}, `${Math.round(max / 2).toLocaleString('en-US')} ft`), h('span', {}, `${max.toLocaleString('en-US')} ft`)),
    h('p', { class: 'hist__caption' }, `Higher than ${d.percentile}% of today’s climbers`),
    h('p', { class: 'hist__note' }, d.players ? `Estimate shifted by ${d.players.toLocaleString('en-US')} real climb${d.players === 1 ? '' : 's'} today.` : 'Estimated from how common today’s answers are, until real climbs come in.'),
  );
  void youFt;
}

/** Every accepted answer for one prompt, grouped by tier, with counts. */
export function answerBankBody(bank: AnswerBankView, mine: PromptResult | undefined): HTMLElement {
  const yours = mine?.outcome.kind === 'accepted' ? mine.outcome.canonical : null;
  const filter = h('input', { class: 'bank__filter', type: 'search', placeholder: `Search ${bank.total.toLocaleString('en-US')} answers`, 'aria-label': 'Search answers' }) as HTMLInputElement;
  const sections = bank.tiers.slice().reverse().map((t) => {
    const items = t.answers.map((a) => h('li', { class: a === yours ? 'bank__mine' : '' }, a));
    const hiddenCount = t.count - t.answers.length;
    return h('section', { class: 'bank__tier', style: `--chip: var(--tier-${t.tier})` },
      h('h3', {}, h('span', { class: 'tier-chip', 'data-tier': t.tier, style: `--chip: var(--tier-${t.tier})` }, TIERS[t.tier].label), ` ${t.count} answer${t.count === 1 ? '' : 's'} · +${TIERS[t.tier].points} each`),
      h('ul', { class: 'bank__list' }, ...items),
      hiddenCount ? h('p', { class: 'bank__hidden' }, `${hiddenCount} more not listed (valid, but kept out of reveals).`) : null,
    );
  });
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    for (const li of [...(filter.parentElement?.querySelectorAll('.bank__list li') ?? [])] as HTMLElement[]) li.hidden = !!q && !li.textContent!.toLowerCase().includes(q);
  });
  return h('div', { class: 'bank' },
    h('p', { class: 'bank__summary' }, `${bank.total.toLocaleString('en-US')} accepted answers. Rarer tiers first.`, yours ? h('span', {}, ' Yours is highlighted.') : null),
    filter,
    ...sections,
  );
}
