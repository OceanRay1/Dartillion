import { h } from '../ui/dom';
import type { Screen } from './types';

export function loadingScreen(message = 'Lacing up…'): Screen {
  const el = h(
    'section',
    { class: 'screen screen--status', 'aria-busy': 'true' },
    h('div', { class: 'loader', role: 'img', 'aria-label': 'Loading' }, h('i'), h('i'), h('i')),
    h('p', { class: 'status__text' }, message),
  );
  return { key: 'loading', el };
}

export function errorScreen(title: string, message: string, action?: { label: string; run: () => void }): Screen {
  const button = action ? h('button', { class: 'btn', type: 'button' }, action.label) : null;
  button?.addEventListener('click', action!.run);
  const el = h(
    'section',
    { class: 'screen screen--status' },
    h('div', { class: 'frame frame--night status__card' }, h('h1', { class: 'status__title' }, title), h('p', {}, message), button),
  );
  return { key: `error:${title}`, el, focusTarget: () => button };
}
