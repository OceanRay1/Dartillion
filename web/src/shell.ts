import { TIERS, type TierId } from '../../src/engine/tiers';
import { h, svg } from './ui/dom';
import { ICONS } from './ui/icons';

export interface TopbarHandlers {
  onHelp(): void;
  onStats(): void;
  onSettings(): void;
  onToggleSound(): void;
}

export interface Topbar {
  setMeta(text: string): void;
  setSound(on: boolean): void;
  /** One blaze per prompt: done ones take their tier colour, the current one is lit. */
  setProgress(results: ReadonlyArray<TierId | 'timeout'>, current: number | null, total: number): void;
}

export function renderTopbar(el: HTMLElement, handlers: TopbarHandlers): Topbar {
  const meta = h('span', { class: 'topbar__meta' });
  const blazes = h('ol', { class: 'blazes', 'aria-label': 'Prompts' });
  const sound = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sound', 'aria-pressed': 'true' });
  sound.addEventListener('click', handlers.onToggleSound);
  const button = (label: string, icon: string, fn: () => void) => {
    const b = h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label }, svg(icon));
    b.addEventListener('click', fn);
    return b;
  };
  el.replaceChildren(
    h('div', { class: 'topbar__left' }, h('p', { class: 'topbar__mark' }, 'Dartillion'), meta),
    blazes,
    h(
      'nav',
      { class: 'topbar__actions', 'aria-label': 'Game menu' },
      sound,
      button('How to play', ICONS.help, handlers.onHelp),
      button('Your stats', ICONS.stats, handlers.onStats),
      button('Settings', ICONS.settings, handlers.onSettings),
    ),
  );
  let lastProgress = '';
  return {
    setMeta(text) {
      meta.textContent = text;
    },
    setSound(on) {
      sound.setAttribute('aria-pressed', String(on));
      sound.title = on ? 'Sound on' : 'Sound off';
      sound.replaceChildren(svg(on ? ICONS.soundOn : ICONS.soundOff));
    },
    setProgress(results, current, total) {
      const key = `${results.join(',')}|${current}|${total}`;
      if (key === lastProgress) return;
      lastProgress = key;
      blazes.replaceChildren(
        ...Array.from({ length: total }, (_, i) => {
          const r = results[i];
          const label = r ? (r === 'timeout' ? 'out of time' : TIERS[r].label) : i === current ? 'now' : 'to come';
          return h('li', {
            class: 'blaze',
            'data-state': r ? 'done' : i === current ? 'now' : 'todo',
            style: r ? `--chip: var(--tier-${r})` : null,
            'aria-label': `Prompt ${i + 1}, ${label}`,
          }, String(i + 1));
        }),
      );
    },
  };
}

/** Keeps --vvh equal to the visible viewport so cards sit above the keyboard. */
export function trackVisualViewport(): void {
  const vv = window.visualViewport;
  const update = () => {
    const height = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--vvh', `${Math.round(height)}px`);
    // An on-screen keyboard shrinks the visual viewport well below the layout one.
    document.documentElement.classList.toggle('keyboard-open', height < window.innerHeight * 0.75);
  };
  update();
  vv?.addEventListener('resize', update);
  window.addEventListener('resize', update);
}
