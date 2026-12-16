/**
 * The reveal, Krillion-style: one compact row per prompt showing only your
 * answer. Tap a row to open every answer for it, with tier filters and a
 * search box. One row open at a time.
 *
 * Never shows how often an answer was picked (privacy rule).
 */
import { TIERS, TIER_IDS, type TierId } from '../../../src/engine/tiers';
import type { PromptReveal } from '../../../src/validate/reveal';
import type { AnswerBankView } from '../../../server/protocol';
import { h } from '../ui/dom';

export interface RevealRound {
  promptText: string;
  /** null when the clock ran out. */
  yours: { canonical: string; tier: TierId; points: number } | null;
  /** null until the reveal arrives. */
  bank: AnswerBankView | null;
  lonePine: PromptReveal['lonePine'] | null;
}

export interface RevealState {
  rounds: RevealRound[];
  loading: boolean;
  error: string | null;
}

export interface RevealList {
  el: HTMLElement;
  /** Re-render; keeps the open row, filter and search. */
  update(state: RevealState): void;
  /** Open one row and scroll to it (from the climb log). */
  open(index: number): void;
}

const PAGE = 100;
const RAREST_FIRST: readonly TierId[] = [...TIER_IDS].sort((a, b) => TIERS[b].points - TIERS[a].points);
const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function revealList(initial: RevealState, onRetry: () => void): RevealList {
  let state = initial;
  let openIndex = -1;
  let filter: TierId | null = null;
  let query = '';
  let shown = PAGE;

  const el = h('ol', { class: 'frame rv' });

  const render = () => {
    const active = document.activeElement;
    const keepSearch = active instanceof HTMLInputElement && active.classList.contains('rv__search');
    el.replaceChildren(...state.rounds.map(roundEl));
    if (keepSearch) {
      const box = el.querySelector<HTMLInputElement>('.rv__search');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }
  };

  const setOpen = (i: number, scroll: boolean) => {
    openIndex = i;
    filter = null;
    query = '';
    shown = PAGE;
    render();
    if (scroll && i >= 0) el.querySelector(`#rv-row-${i}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  function roundEl(r: RevealRound, i: number): HTMLElement {
    const isOpen = openIndex === i;
    const tier: TierId | 'timeout' = r.yours?.tier ?? 'timeout';
    const chip = h('span', { class: 'tier-chip', 'data-tier': tier, style: `--chip: var(--tier-${tier})${tier === 'timeout' ? '; color: var(--snow)' : ''}` },
      r.yours ? TIERS[r.yours.tier].label : 'Out of time');
    const head = h('button', {
      class: 'rv__row',
      id: `rv-row-${i}`,
      type: 'button',
      'aria-expanded': String(isOpen),
      'aria-controls': `rv-panel-${i}`,
    },
      h('span', { class: 'rv__num' }, String(i + 1)),
      h('span', { class: 'rv__main' },
        h('span', { class: 'rv__prompt' }, r.promptText),
        h('span', { class: 'rv__line' },
          r.yours ? h('span', { class: 'rv__yours' }, r.yours.canonical) : h('span', { class: 'rv__yours rv__yours--none' }, 'No answer'),
          chip,
        ),
      ),
      h('span', { class: 'rv__pts' }, r.yours ? `+${r.yours.points}` : '0'),
      h('span', { class: 'rv__chev', 'aria-hidden': 'true' }),
    );
    head.addEventListener('click', () => setOpen(isOpen ? -1 : i, false));
    return h('li', { class: 'rv__round', 'data-open': String(isOpen) }, head, isOpen ? panelEl(r, i) : null);
  }

  function panelEl(r: RevealRound, i: number): HTMLElement {
    const panel = h('div', { class: 'rv__panel', id: `rv-panel-${i}`, role: 'region', 'aria-labelledby': `rv-row-${i}` });
    const bank = r.bank;
    if (!bank) {
      if (state.loading) {
        panel.append(h('p', { class: 'rv__status' }, h('span', { class: 'loader', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), ' Unrolling the trail map…'));
      } else {
        const retry = h('button', { class: 'btn btn--parchment', type: 'button' }, 'Try again');
        retry.addEventListener('click', onRetry);
        panel.append(h('p', { class: 'rv__status' }, state.error ?? 'The answers didn’t load.'), retry);
      }
      return panel;
    }

    const counts = new Map(bank.tiers.map((t) => [t.tier, t.count]));
    const chipBtn = (id: TierId | null, text: string, count: number) => {
      const b = h('button', { class: 'rv__chip', type: 'button', 'aria-pressed': String(filter === id), style: id ? `--chip: var(--tier-${id})` : null },
        text, h('span', { class: 'rv__chip-n' }, count.toLocaleString('en-US')));
      b.addEventListener('click', () => {
        filter = id;
        shown = PAGE;
        render();
      });
      return b;
    };
    const chips = h('div', { class: 'rv__chips', role: 'group', 'aria-label': 'Filter by tier' },
      chipBtn(null, 'All', bank.total),
      ...RAREST_FIRST.filter((t) => (counts.get(t) ?? 0) > 0).map((t) => chipBtn(t, TIERS[t].label, counts.get(t)!)),
    );

    const search = h('input', {
      class: 'rv__search', type: 'search', placeholder: 'Search all answers…', 'aria-label': 'Search all answers', autocomplete: 'off', spellcheck: 'false',
    }) as HTMLInputElement;
    search.value = query;
    search.addEventListener('input', () => {
      query = search.value;
      shown = PAGE;
      render();
    });

    const order = new Map(RAREST_FIRST.map((t, n) => [t, n]));
    const all = [...bank.tiers]
      .sort((a, b) => (order.get(a.tier) ?? 99) - (order.get(b.tier) ?? 99))
      .flatMap((t) => t.answers.map((name) => ({ name, tier: t.tier })));
    const hidden = bank.tiers.reduce((n, t) => n + t.count - t.answers.length, 0);
    const q = fold(query);
    const matches = all.filter((a) => (!filter || a.tier === filter) && (!q || fold(a.name).includes(q)));
    const mine = r.yours ? fold(r.yours.canonical) : null;
    const lp = r.lonePine;
    const lpSource = lp?.sources[0];

    const list = h('ul', { class: 'rv__answers' },
      ...matches.slice(0, shown).map((a) => {
        const isMine = mine !== null && fold(a.name) === mine;
        const isPine = lp !== null && a.name === lp.canonical;
        return h('li', { class: 'rv__answer', 'data-mine': String(isMine), style: `--chip: var(--tier-${a.tier})` },
          h('span', { class: 'rv__mark', 'aria-hidden': 'true' }),
          h('span', { class: 'rv__answer-main' },
            h('span', { class: 'rv__answer-name' },
              a.name,
              isPine && lp?.detail ? h('span', { class: 'rv__detail' }, ` ${lp.detail}`) : null,
              isMine ? h('span', { class: 'rv__you' }, 'You') : null,
            ),
            isPine && lp?.fact ? h('span', { class: 'rv__fact' }, lp.fact) : null,
            isPine && lpSource
              ? h('span', { class: 'rv__source' }, 'Source: ', h('a', { href: lpSource.url, target: '_blank', rel: 'noopener noreferrer' }, lpSource.title))
              : null,
          ),
          h('span', { class: 'rv__answer-pts' }, `+${TIERS[a.tier].points}`, h('span', { class: 'sr-only' }, `, ${TIERS[a.tier].label}`)),
        );
      }),
    );
    list.addEventListener('scroll', () => {
      if (!list.isConnected) return; // an older copy, already replaced
      if (shown < matches.length && list.scrollTop + list.clientHeight > list.scrollHeight - 80) {
        const top = list.scrollTop;
        shown += PAGE;
        render();
        const again = el.querySelector<HTMLElement>('.rv__answers');
        if (again) again.scrollTop = top;
      }
    });

    const foot = h('p', { class: 'rv__foot' },
      h('span', {}, matches.length === 0
        ? `No answers match “${query.trim()}”`
        : `${Math.min(shown, matches.length).toLocaleString('en-US')} of ${matches.length.toLocaleString('en-US')} answers`),
      h('span', {}, shown < matches.length ? 'Scroll for more' : !filter && !q && hidden > 0 ? `${hidden.toLocaleString('en-US')} more kept secret` : ''),
    );

    panel.append(chips, search, list, foot);
    return panel;
  }

  render();
  return {
    el,
    update(next) {
      state = next;
      render();
    },
    open(i) {
      setOpen(i, true);
    },
  };
}
