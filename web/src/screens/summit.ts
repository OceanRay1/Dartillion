import { CLIMB_RANKS, TIERS, type TierId } from '../../../src/engine/tiers';
import type { PromptReveal } from '../../../src/validate/reveal';
import type { PromptResult } from '../../../src/engine/types';
import type { AnswerBankView, Distribution } from '../../../server/protocol';
import { elevationFt } from '../../../src/engine/scoring';
import { fmtCountdown } from '../copy';
import { highestReached } from '../landmarks';
import type { ClimbRecord } from '../storage';
import { h } from '../ui/dom';
import { revealList, type RevealState } from './reveal-list';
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
  /** No longer used: the climb log now opens that prompt's row in the reveal list. */
  onAnswers?(promptIndex: number): void;
}

export function summitScreen(props: SummitProps): Screen {
  const { record } = props;

  const revealState = (): RevealState => {
    const st = props.revealState();
    const banks = props.extras()?.banks;
    return {
      loading: st.loading,
      error: st.error ?? (st.reveals && !banks ? 'The answer list isn’t available for this climb.' : null),
      rounds: record.results.map((r, i) => ({
        promptText: record.prompts[i]?.text ?? '',
        yours: r.outcome.kind === 'accepted' ? { canonical: r.outcome.canonical, tier: r.outcome.tier, points: r.outcome.points } : null,
        bank: banks?.[i] ?? null,
        lonePine: st.reveals?.[i]?.lonePine ?? null,
      })),
    };
  };
  const reveals = revealList(revealState(), props.onRetryReveal);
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
      pin.addEventListener('click', () => reveals.open(i));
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
    h('p', { class: 'reveals__hint' }, 'Tap a prompt for every answer'),
    reveals.el,
    h('p', { class: 'summit__footer' }, btn('Your stats', 'btn--quiet', props.onStats)),
  );

  let lastReveal = '';
  let histDone = false;
  const refresh = () => {
    const x = props.extras();
    if (x?.distribution && !histDone) {
      histDone = true;
      renderHistogram(histogram, x.distribution, record.elevationFt);
      rankLine.textContent = `Top ${Math.max(1, 100 - x.distribution.percentile)}% today`;
    }
    // Only re-render the list when the reveal's state actually changes,
    // so an open row's scroll position and search box survive other updates.
    const st = props.revealState();
    const key = `${st.loading}|${st.error}|${!!st.reveals}|${!!x?.banks}`;
    if (key !== lastReveal) {
      lastReveal = key;
      reveals.update(revealState());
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

/**
 * Today's climbers as a smooth curve (like Krillion's), the area left of your
 * score lit up, and a gold marker where you landed.
 */
function renderHistogram(el: HTMLElement, d: Distribution, youFt: number): void {
  const W = 600;
  const H = 150;
  // Light smoothing so a handful of real climbs doesn't make the curve lumpy.
  const kernel = [1, 2, 3, 2, 1];
  const smooth = d.bins.map((_, i) => {
    let sum = 0;
    let wsum = 0;
    kernel.forEach((k, j) => {
      const v = d.bins[i + j - 2];
      if (v !== undefined) {
        sum += v * k;
        wsum += k;
      }
    });
    return wsum ? sum / wsum : 0;
  });
  const peak = Math.max(...smooth, 1e-9);
  const n = smooth.length;
  const pts: Array<[number, number]> = [[0, H], ...smooth.map((v, i): [number, number] => [((i + 0.5) / n) * W, H - (v / peak) * H * 0.9]), [W, H]];
  // Catmull-Rom through the points, as cubic Béziers; control points never dip below the baseline.
  let path = `M ${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, Math.min(H, p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, Math.min(H, p2[1] - (p3[1] - p1[1]) / 6)];
    path += ` C ${c1[0]!.toFixed(1)} ${c1[1]!.toFixed(1)}, ${c2[0]!.toFixed(1)} ${c2[1]!.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  const youX = Math.max(0, Math.min(1, d.points / d.max));
  // Height of the curve at the player's score, for the marker.
  const fx = youX * n - 0.5;
  const lo = Math.max(0, Math.min(n - 1, Math.floor(fx)));
  const hi = Math.min(n - 1, lo + 1);
  const t = Math.max(0, Math.min(1, fx - lo));
  const youY = ((smooth[lo]! * (1 - t) + smooth[hi]! * t) / peak) * 0.9;

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'hist__svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs>
      <linearGradient id="hist-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--hist-fill)" stop-opacity="0.55"/>
        <stop offset="1" stop-color="var(--hist-fill)" stop-opacity="0.04"/>
      </linearGradient>
      <clipPath id="hist-below"><rect x="0" y="0" width="${(youX * W).toFixed(1)}" height="${H}"/></clipPath>
    </defs>
    <path class="hist__area" d="${path} Z" fill="url(#hist-fill)"/>
    <path class="hist__area hist__area--below" d="${path} Z" clip-path="url(#hist-below)"/>
    <path class="hist__line" d="${path}" fill="none" vector-effect="non-scaling-stroke"/>
    <line class="hist__base" x1="0" y1="${H - 0.5}" x2="${W}" y2="${H - 0.5}" vector-effect="non-scaling-stroke"/>`;

  const marker = h('span', { class: 'hist__marker', style: `--x: ${(youX * 100).toFixed(2)}%; --y: ${(youY * 100).toFixed(2)}%` },
    h('span', { class: 'hist__you' }, 'You'));
  const plot = h('div', { class: 'hist__plot', role: 'img', 'aria-label': `Higher than ${d.percentile}% of today’s climbers.` });
  plot.append(svg, marker);

  const max = elevationFt(d.max, d.max);
  const tick = (ft: number) => `${(ft / 1000).toLocaleString('en-US')}k ft`;
  el.hidden = false;
  el.replaceChildren(
    plot,
    h('div', { class: 'hist__axis', 'aria-hidden': 'true' },
      ...[0, 1000, 2000, 3000, 4000].map((ft) => h('span', { style: `--at: ${((ft / max) * 100).toFixed(2)}%` }, ft ? tick(ft) : '0')),
      h('span', { class: 'hist__axis-end' }, `${max.toLocaleString('en-US')} ft`)),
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
