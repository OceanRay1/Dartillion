/**
 * Zone markers on the left margin. Each sits at the height its zone begins
 * and stays quiet; the zone you're in lights up and stays pinned near the
 * bottom of the screen while you're in it.
 */
import type { Effects } from './effects';
import { ZONES } from './landmarks';
import { h } from './ui/dom';

export function createZoneRail(root: HTMLElement, fx: Effects): () => void {
  const marks = ZONES.map((z) => h('div', { class: 'zone-mark' }, h('i', { 'aria-hidden': 'true' }), h('span', {}, z.name)));
  root.replaceChildren(...marks);
  root.setAttribute('aria-hidden', 'true');
  let current = -1;
  return fx.onFrame((view) => {
    const height = window.innerHeight;
    if (view.zone !== current) {
      // Chime only when climbing into a higher zone, not on load or on the title screen.
      if (current >= 0 && view.zone > current && !view.phaseTitle) {
        fx.zone();
        const el = marks[view.zone];
        el?.classList.remove('zone-mark--pulse');
        void el?.offsetWidth;
        el?.classList.add('zone-mark--pulse');
      }
      current = view.zone;
    }
    marks.forEach((el, i) => {
      const natural = view.zoneYs[i] ?? -100;
      const here = i === view.zone;
      const y = here ? Math.min(natural, height * 0.86) : natural;
      el.style.transform = `translateY(${Math.round(y)}px)`;
      el.dataset.state = here ? 'here' : natural < height * 0.08 || natural > height * 0.92 ? 'off' : 'dim';
    });
  });
}
