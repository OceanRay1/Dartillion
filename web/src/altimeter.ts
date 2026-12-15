/**
 * The altimeter down the side of the screen: 0 to 4,802 ft with the named
 * landmarks, and a marker that climbs with you.
 */
import { GAME_CONFIG } from '../../src/engine/config';
import { LANDMARKS } from './landmarks';
import { h } from './ui/dom';

export interface Altimeter {
  set(ft: number, animate: boolean): void;
}

export function createAltimeter(root: HTMLElement): Altimeter {
  const top = GAME_CONFIG.summitFt;
  const pct = (ft: number) => `${(ft / top) * 100}%`;
  const readout = h('span', { class: 'alt__readout' }, '0 ft');
  const marker = h('div', { class: 'alt__marker' }, readout);
  const rail = h('div', { class: 'alt__rail' },
    ...[1000, 2000, 3000, 4000].map((ft) => h('span', { class: 'alt__tick', style: `bottom: ${pct(ft)}` }, `${ft / 1000}k`)),
    ...LANDMARKS.filter((l) => l.kind !== 'start').map((l) =>
      h('span', { class: `alt__mark alt__mark--${l.kind}`, style: `bottom: ${pct(l.ft)}`, 'data-ft': String(l.ft) }, h('span', { class: 'alt__label' }, l.kind === 'summit' ? 'Summit' : l.label)),
    ),
    marker,
  );
  root.replaceChildren(rail);
  root.setAttribute('aria-hidden', 'true');

  let shown = 0;
  let raf = 0;
  const render = (ft: number) => {
    marker.style.bottom = pct(ft);
    readout.textContent = `${Math.round(ft).toLocaleString('en-US')} ft`;
    for (const m of rail.querySelectorAll<HTMLElement>('.alt__mark')) m.dataset.passed = String(Number(m.dataset.ft) <= ft);
  };
  render(0);

  return {
    set(ft, animate) {
      cancelAnimationFrame(raf);
      const from = shown;
      shown = ft;
      if (!animate || ft <= from) return render(ft);
      const start = performance.now();
      const dur = 1500;
      const stepFrame = (now: number) => {
        const f = Math.min(1, (now - start) / dur);
        // Stepped like the moose: eight discrete jumps.
        render(from + (ft - from) * (f >= 1 ? 1 : Math.floor(f * 8) / 8));
        if (f < 1) raf = requestAnimationFrame(stepFrame);
      };
      raf = requestAnimationFrame(stepFrame);
    },
  };
}
