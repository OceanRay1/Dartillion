/**
 * The slim elevation rail on the right edge: 1k ticks, the summit at the top,
 * and a small glowing marker with your height that climbs with the moose.
 */
import { GAME_CONFIG } from '../../src/engine/config';
import { h } from './ui/dom';

export interface Altimeter {
  set(ft: number, animate: boolean): void;
}

const CLIMB_MS = 1700;
const ease = (f: number) => (f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2);

export function createAltimeter(root: HTMLElement): Altimeter {
  const top = GAME_CONFIG.summitFt;
  const pct = (ft: number) => `${(Math.min(ft, top) / top) * 100}%`;
  const readout = h('b', { class: 'alt__readout' }, '0 ft');
  const marker = h('span', { class: 'alt__marker' }, h('i'), readout);
  const rail = h('div', { class: 'alt__rail' },
    ...[1000, 2000, 3000, 4000].map((ft) => h('span', { class: 'alt__tick', style: `bottom: ${pct(ft)}` }, `${ft / 1000}k`)),
    h('span', { class: 'alt__tick alt__tick--summit', style: 'bottom: 100%' }, 'Summit'),
    marker,
  );
  root.replaceChildren(rail);
  root.setAttribute('aria-hidden', 'true');

  let shown = 0;
  let raf = 0;
  const render = (ft: number) => {
    marker.style.bottom = pct(ft);
    readout.textContent = `${Math.round(Math.min(ft, top)).toLocaleString('en-US')} ft`;
  };
  render(0);
  return {
    set(ft, animate) {
      cancelAnimationFrame(raf);
      const from = shown;
      shown = Math.min(ft, top);
      if (!animate || shown <= from) return render(shown);
      const start = performance.now();
      const step = (now: number) => {
        const f = Math.min(1, (now - start) / CLIMB_MS);
        render(from + (shown - from) * ease(f));
        if (f < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    },
  };
}
