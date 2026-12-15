/**
 * Pixel sprites as strings. One character per pixel; '.' is transparent.
 * The moose faces right; the renderer mirrors it on left-going switchbacks.
 */
export const PALETTE: Record<string, string> = {
  b: '#7a5634', // body
  d: '#4a321d', // shadow / legs
  a: '#e6dab8', // antlers
  h: '#2e6b4a', // knit hat
  p: '#d9a93e', // hat pom
  e: '#0e2419', // eye
  n: '#c08b5c', // snout
  l: '#f2c14e', // lantern
  f: '#c8553d', // flair scarf
};

const MOOSE_TOP = [
  '..a.a...a.a.....',
  '..aaa...aaa.....',
  '...aa.p.aa......',
  '.....hhhh.......',
  '....hhhhhh......',
  '....bbbbbbb.....',
  '....bbbebbbnn...',
  '.....bbbbbnnnl..',
  '.ff..fbbbb...l..',
  'bbbbbbfbbb......',
  'bbbbbbbbbb......',
  'bbbbbbbbbd......',
];

const LEGS_A = ['.d..d...d..d....', '.d..d...d..d....', '.d..d...d..d....'];
const LEGS_B = ['..d..d...d.d....', '.d...d..d...d...', '.d....d.d...d...'];
const SIT = ['dbbbbbbbbbd.....', 'dd.......dd.....', '................'];

export const MOOSE_FRAMES = {
  stand: [...MOOSE_TOP, ...LEGS_A],
  step: [...MOOSE_TOP, ...LEGS_B],
  sit: ['................', ...MOOSE_TOP.slice(0, 11), ...SIT].slice(0, 15),
};

export const PINE = [
  '..g..',
  '.ggg.',
  '..g..',
  '.ggg.',
  'ggggg',
  '..t..',
];

export const LODJ = [
  '....rr....',
  '..rrrrrr..',
  '.rrrrrrrr.',
  'rrrrrrrrrr',
  '.wwwwwwww.',
  '.wwyywwyw.',
  '.wwyywwww.',
  '.wwwwwwww.',
];

export const LODJ_PALETTE: Record<string, string> = { r: '#3a2a1c', w: '#5c4128', y: '#f2c14e' };

export type Sprite = readonly string[];

export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite,
  x: number,
  y: number,
  palette: Record<string, string>,
  flip = false,
): void {
  const w = sprite[0]!.length;
  for (let row = 0; row < sprite.length; row++) {
    const line = sprite[row]!;
    for (let col = 0; col < w; col++) {
      const ch = line[col]!;
      if (ch === '.') continue;
      const color = palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x + (flip ? w - 1 - col : col), y + row, 1, 1);
    }
  }
}
