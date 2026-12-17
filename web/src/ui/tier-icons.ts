/** A 12×12 pixel icon per tier for the reveal card, drawn as crisp SVG rects. */
import type { TierId } from '../../../src/engine/tiers';

const ICONS: Record<TierId | 'timeout', { p: Record<string, string>; a: string[] }> = {
  // A lanyard and ID card
  prospie: { p: { r: '#2e6b4a', k: '#2a1a0e', w: '#fffaf0', g: '#8aa595' }, a: ['..r......r..', '...r....r...', '....r..r....', '.....rr.....', '....kkkk....', '..kkkkkkkk..', '..kwwwwwwk..', '..kwggwwwk..', '..kwggwkkk..', '..kwwwwwwk..', '..kwwkkkwk..', '..kkkkkkkk..'] },
  // The tour guide's pennant
  tour_guide: { p: { k: '#2a1a0e', Y: '#d9a93e', y: '#a97c1f' }, a: ['..k.........', '..kYYYY.....', '..kYYYYYY...', '..kYYYYYYYy.', '..kYYYYYYy..', '..kYYYYy....', '..kyy.......', '..k.........', '..k.........', '..k.........', '.kkk........', '.kkk........'] },
  // A Trips thermos
  trippee: { p: { k: '#2a1a0e', R: '#c8553d', G: '#2f7a4a', g: '#8fe0a6' }, a: ['....kkkk....', '....kRRk....', '...kkkkkk...', '...kGGGGk...', '...kgGGGk...', '...kgGGGk...', '...kGGGGk...', '...kgGGGk...', '...kGGGGk...', '...kGGGGk...', '...kkkkkk...', '............'] },
  // A hiking boot
  uga: { p: { k: '#2a1a0e', B: '#7a5634', b: '#a8794a', l: '#fffaf0', T: '#141414' }, a: ['..kkkk......', '..kbBk......', '..kbBk......', '..kblk......', '..kbBk......', '..kbBkkk....', '..kbBBBBk...', '..kbBBBBBk..', '..kbBBBBBBk.', '.kkkkkkkkkk.', '.kTkTkTkTkk.', '............'] },
  // A Lodj lantern
  croo: { p: { k: '#2a1a0e', Y: '#a97c1f', L: '#f2c14e', W: '#fff6c0' }, a: ['....kkkk....', '...k....k...', '...kkkkkk...', '..kYYYYYYk..', '..kYLLLLYk..', '..kYLWWLYk..', '..kYLWWLYk..', '..kYLLLLYk..', '..kYYYYYYk..', '...kkkkkk...', '....kkkk....', '............'] },
  // The Lone Pine
  lone_pine: { p: { Y: '#ffd24a', y: '#c99630', k: '#5e4428' }, a: ['.....Y......', '....YYy.....', '....YYy.....', '...YYYyy....', '....YYy.....', '...YYYyy....', '..YYYYyyy...', '...YYYyy....', '..YYYYyyy...', '.YYYYYyyyy..', '.....k......', '....kkk.....'] },
  // An hourglass
  timeout: { p: { k: '#2a1a0e', S: '#d9a93e' }, a: ['..kkkkkkkk..', '...kSSSSk...', '...kSSSSk...', '....kSSk....', '.....kk.....', '.....kk.....', '....k..k....', '...k.SS.k...', '...kSSSSk...', '..kkkkkkkk..', '............', '............'] },
};

export function tierIcon(tier: TierId | 'timeout'): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('class', 'stamp__icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const icon = ICONS[tier];
  icon.a.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', String(x));
      r.setAttribute('y', String(y));
      r.setAttribute('width', '1');
      r.setAttribute('height', '1');
      r.setAttribute('fill', icon.p[ch] ?? '#000');
      svg.append(r);
    });
  });
  return svg;
}
