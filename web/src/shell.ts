import { h, svg } from './ui/dom';
import { ICONS } from './ui/icons';

/** Campus signage for the marquee. Atmosphere, not facts. */
export const MARQUEE_ITEMS = [
  'BUS TO THE LODJ NOW BOARDING',
  'SUNRIKE 3:00 AM',
  'FOCO DARK SIDE',
  'BLITZ (1)',
  'SALTY DOG RAG',
  'FLAIR REQUIRED',
  'D-PLAN: ON OFF ON',
  'FFB',
  'BIG WEEKEND',
  'OCCOM POND',
  'SUMMIT 4,802 FT',
  'NEW CLIMB EVERY MIDNIGHT ET',
];

const SIGN_STYLES = ['trail', 'gold', 'parchment', 'ember', 'night', 'violet'] as const;

export function renderMarquee(el: HTMLElement): void {
  const items = () => MARQUEE_ITEMS.map((t, i) => h('span', { class: `marquee__item sign sign--${SIGN_STYLES[i % SIGN_STYLES.length]}` }, t));
  el.replaceChildren(h('div', { class: 'marquee__track' }, ...items(), ...items()));
}

export interface TopbarHandlers {
  onHelp(): void;
  onStats(): void;
  onSettings(): void;
  onToggleSound(): void;
}

export interface Topbar {
  setMeta(text: string): void;
  setSound(on: boolean): void;
}

export function renderTopbar(el: HTMLElement, handlers: TopbarHandlers): Topbar {
  const meta = h('span', { class: 'topbar__meta' });
  const sound = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sound', 'aria-pressed': 'true' });
  sound.addEventListener('click', handlers.onToggleSound);
  const button = (label: string, icon: string, fn: () => void) => {
    const b = h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label }, svg(icon));
    b.addEventListener('click', fn);
    return b;
  };
  el.replaceChildren(
    h('div', { class: 'topbar__left' }, h('p', { class: 'topbar__mark' }, 'DARTILLION'), meta),
    h(
      'nav',
      { class: 'topbar__actions', 'aria-label': 'Game menu' },
      sound,
      button('How to play', ICONS.help, handlers.onHelp),
      button('Your stats', ICONS.stats, handlers.onStats),
      button('Settings', ICONS.settings, handlers.onSettings),
    ),
  );
  return {
    setMeta(text) {
      meta.textContent = text;
    },
    setSound(on) {
      sound.setAttribute('aria-pressed', String(on));
      sound.title = on ? 'Sound on' : 'Sound off';
      sound.replaceChildren(svg(on ? ICONS.soundOn : ICONS.soundOff));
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
