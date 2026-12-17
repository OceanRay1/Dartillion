/**
 * Pixel sprites as strings, one character per pixel; '.' is transparent.
 * Everything is lit from the west, so the left side of each sprite is the lit side.
 */
import { MOOSE_TOPLIGHT, OUTLINE } from './palette';

export type Sprite = readonly string[];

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
export const MOOSE = {
  stand: [...MOOSE_TOP, '.d..d...d..d....', '.d..d...d..d....', '.d..d...d..d....'],
  step: [...MOOSE_TOP, '..d..d...d.d....', '.d...d..d...d...', '.d....d.d...d...'],
  sit: ['................', ...MOOSE_TOP.slice(0, 11), 'dbbbbbbbbbd.....', 'dd.......dd.....', '................'],
};

export const SPR = {
  pine: ['..G..', '.GGg.', '.GGg.', 'GGGgg', '.GGg.', 'GGggg', '..t..'],
  spire: ['..G..', '..Gg.', '.GGg.', '.GGg.', '.GGgg', 'GGGgg', '.GGg.', 'GGGgg', '..t..'],
  round: ['.GGg.', 'GGGgg', 'GGggg', '.Ggg.', '..t..'],
  krumm: ['..Gg.', '.GGgg', 'GGgg.'],
  krumm2: ['.Gg..', 'GGgg.', '.GGgg'],
  // Flag trees: the prevailing wind strips the west side, so branches stream east.
  flag: ['..G....', '..Gg...', '..G....', '..GGgg.', '..Gg...', '..GGggg', '..Gg...', '..t....'],
  flagSmall: ['.G...', '.GGg.', '.G...', '.GGgg', '.t...'],
  rock: ['.LLm.', 'LLmms', 'Lmmss'],
  boulder: ['..LLm..', '.LLmmm.', 'LLmmmss'],
  shelf: ['LLLLLLLLm..', 'mmmmmmmmsss'],
  cairn: ['..L..', '.Lm..', '.LLm.', 'LLmms'],
  lodj: ['......c.....', '....RRcrr...', '..RRRRrrrr..', '.RRRRRrrrrr.', 'RRRRRRrrrrrr', '.wwwwwwwwww.', '.wyywwyywyw.', '.wyywwyywww.', '.wwwwwwwwww.'],
  bus: ['.wwwwwwwwwwwwww.', 'wyywyywyywyywyww', 'wwwwwwwwwwwwwwwl', 'gggggggggggggggg', 'wwwwwwwwwwwwwwww', '..kk.......kk...'],
} satisfies Record<string, Sprite>;

/** 3×5 digits for the summit sign. */
export const DIGITS: Record<string, Sprite> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '8': ['###', '#.#', '###', '#.#', '###'],
};

export function drawSprite(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number, pal: Record<string, string>, flip = false): void {
  const w = s[0]!.length;
  for (let r = 0; r < s.length; r++) {
    const row = s[r]!;
    for (let c = 0; c < w; c++) {
      const ch = row[c]!;
      if (ch === '.') continue;
      const col = pal[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x + (flip ? w - 1 - c : c), y + r, 1, 1);
    }
  }
}

/**
 * The player's sprite: a 1px dark outline so it reads on every zone, warm
 * light along its top edge, then the art.
 */
export function drawHero(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number, pal: Record<string, string>, flip = false, toplight: Record<string, string> = MOOSE_TOPLIGHT): void {
  const w = s[0]!.length;
  const on = (r: number, c: number) => r >= 0 && r < s.length && c >= 0 && c < w && s[r]![c] !== '.';
  ctx.fillStyle = OUTLINE;
  for (let r = -1; r <= s.length; r++) {
    for (let c = -1; c <= w; c++) {
      if (on(r, c)) continue;
      if (on(r - 1, c) || on(r + 1, c) || on(r, c - 1) || on(r, c + 1)) ctx.fillRect(x + (flip ? w - 1 - c : c), y + r, 1, 1);
    }
  }
  for (let r = 0; r < s.length; r++) {
    for (let c = 0; c < w; c++) {
      const ch = s[r]![c]!;
      if (ch === '.') continue;
      const col = (!on(r - 1, c) && toplight[ch]) || pal[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x + (flip ? w - 1 - c : c), y + r, 1, 1);
    }
  }
}
