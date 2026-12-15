import { CLIMB_RANKS, TIERS, TIER_IDS } from '../../src/engine/tiers';
import { fmtFeet } from './copy';
import { computeStats } from './stats';
import type { Settings, Store } from './storage';
import { h } from './ui/dom';

export function howToBody(answerSeconds: number, promptCount: number): HTMLElement {
  return h('div', { class: 'howto' },
    h('ol', { class: 'howto__rules' },
      h('li', {}, `${promptCount} prompts a day, the same for everyone. Each one names a category, like “Name a piece of Dartmouth slang.”`),
      h('li', {}, `You have ${answerSeconds} seconds to type one answer. Wrong guesses are free; keep trying until the clock runs out.`),
      h('li', {}, 'Any valid answer climbs. Rarer answers climb higher.'),
      h('li', {}, 'Your first accepted answer locks in. One climb per day, new every midnight Eastern.'),
    ),
    h('h3', {}, 'Who would say that?'),
    h('ul', { class: 'howto__tiers' },
      ...TIER_IDS.map((t) => h('li', {},
        h('span', { class: 'tier-chip', 'data-tier': t, style: `--chip: var(--tier-${t})` }, `${TIERS[t].label} +${TIERS[t].points}`),
        ' ', TIERS[t].blurb)),
    ),
    h('h3', {}, 'The climb'),
    h('p', {}, 'Points become elevation on Mount Moosilauke. A perfect day lands on the 4,802-foot summit.'),
    h('p', { class: 'howto__ranks' }, CLIMB_RANKS.map((r) => r.label).join(', then '), '.'),
    h('h3', {}, 'Fine print'),
    h('p', {}, 'Rarity is estimated from documented signals about how well known each answer is, until enough people have played to measure it. Spelling, capitals and punctuation don’t matter, and small typos are forgiven on longer answers.'),
  );
}

export function statsBody(store: Store, todayKey: string): HTMLElement {
  const s = computeStats(store.data.records, todayKey);
  const stat = (value: string | number, label: string) =>
    h('div', { class: 'stat' }, h('span', { class: 'stat__value' }, String(value)), h('span', { class: 'stat__label' }, label));
  if (s.played === 0) {
    return h('div', { class: 'stats stats--empty' }, h('p', {}, 'No climbs yet. Your first one starts your trail days.'));
  }
  const max = Math.max(1, ...Object.values(s.tiers));
  return h('div', { class: 'stats' },
    h('div', { class: 'stats__grid' },
      stat(s.currentStreak, s.currentStreak === 1 ? 'Trail day' : 'Trail days'),
      stat(s.bestStreak, 'Best streak'),
      stat(s.played, s.played === 1 ? 'Climb' : 'Climbs'),
      stat(s.lonePines, s.lonePines === 1 ? 'Lone Pine' : 'Lone Pines'),
      stat(fmtFeet(s.bestElevation), 'Highest'),
      stat(fmtFeet(s.averageElevation), 'Average'),
    ),
    h('h3', {}, 'Every answer you’ve landed'),
    h('ul', { class: 'stats__tiers' },
      ...[...TIER_IDS, 'timeout' as const].map((t) => {
        const n = s.tiers[t];
        const label = t === 'timeout' ? 'Out of time' : TIERS[t].label;
        return h('li', { style: `--chip: var(--tier-${t}); --w: ${(n / max) * 100}%` },
          h('span', { class: 'stats__tier-label' }, label),
          h('span', { class: 'stats__tier-bar' }),
          h('span', { class: 'stats__tier-n' }, String(n)));
      }),
    ),
    s.summits ? h('p', {}, `Summits: ${s.summits}.`) : null,
    lonePineCollection(store),
    store.persistent ? null : h('p', { class: 'stats__warn' }, 'This browser isn’t saving data, so these reset on reload.'),
  );
}

export function settingsBody(settings: Settings, opts: {
  relaxedLocked: boolean;
  onChange(patch: Partial<Settings>): void;
}): HTMLElement {
  const toggle = (id: string, label: string, hint: string, checked: boolean, disabled: boolean, fn: (v: boolean) => void) => {
    const input = h('input', { type: 'checkbox', id, class: 'switch__input', role: 'switch' });
    input.checked = checked;
    input.disabled = disabled;
    input.addEventListener('change', () => fn(input.checked));
    return h('div', { class: 'switch' },
      input,
      h('label', { for: id, class: 'switch__label' }, h('span', { class: 'switch__title' }, label), h('span', { class: 'switch__hint' }, hint)),
    );
  };
  return h('div', { class: 'settings' },
    toggle('set-sound', 'Sound', 'Little knocks, thuds and a bell for Lone Pines.', settings.sound, false, (v) => opts.onChange({ sound: v })),
    toggle('set-relaxed', 'Relaxed timer', opts.relaxedLocked
      ? 'Plus 15 seconds a prompt. You’ve started today’s climb, so this applies from tomorrow.'
      : 'Plus 15 seconds a prompt. Shown on your shared result.',
      settings.relaxed, false, (v) => opts.onChange({ relaxed: v })),
    toggle('set-motion', 'Reduce motion', 'Calms snowfall, shakes and fireworks. Follows your device setting when off.', settings.motion === 'reduce', false, (v) => opts.onChange({ motion: v ? 'reduce' : 'system' })),
  );
}

/** Every Lone Pine you've found, newest first: a reason to come back. */
function lonePineCollection(store: Store): HTMLElement | null {
  const found: Array<{ date: string; answer: string; prompt: string }> = [];
  for (const r of Object.values(store.data.records)) {
    r.reveals?.forEach((rv, i) => {
      if (rv.lonePine.foundIt) found.push({ date: r.dateKey, answer: rv.lonePine.canonical, prompt: r.prompts[i]?.text ?? '' });
    });
  }
  if (!found.length) return h('p', { class: 'stats__pines-empty' }, 'No Lone Pines yet. Each prompt hides one; the reveal shows where.');
  found.sort((a, b) => (a.date < b.date ? 1 : -1));
  return h('div', {},
    h('h3', {}, 'Your Lone Pines'),
    h('ul', { class: 'stats__pines' }, ...found.map((f) => h('li', {}, h('strong', {}, f.answer), h('span', {}, ` ${f.prompt}`)))),
  );
}
