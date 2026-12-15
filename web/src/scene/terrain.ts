/**
 * The mountain, trail and backdrop as pure functions of the canvas size, so
 * the live scene and the share image draw the same Moosilauke.
 */
import { LODJ, LODJ_PALETTE, PINE, drawSprite } from './sprites';

export interface Layout {
  w: number;
  h: number;
  cx: number;
  summitY: number;
  baseY: number;
  halfBase: number;
  snowLine: number;
  treeLine: number;
  top: Int16Array;
  trail: Array<[number, number]>;
  lengths: number[];
  total: number;
}

/** Deterministic pseudo-random numbers, so the mountain never reshuffles. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}

export function layoutFor(w: number, h: number): Layout {
  const portrait = h > w * 1.1;
  const cx = Math.round(w * 0.5);
  const summitY = Math.round(h * (portrait ? 0.5 : 0.5));
  const baseY = h - 2;
  const rise = baseY - summitY;
  const halfBase = Math.max(rise * 1.15, Math.min(w * 0.62, rise * 2.2));
  const r = rng(4802);
  const top = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const d = Math.abs(x - cx) / halfBase;
    // A shoulder on the left (South Peak, roughly) and small steps for texture.
    const shoulder = x < cx ? Math.max(0, 0.08 - Math.abs(d - 0.42) * 0.5) * rise : 0;
    let y = summitY + Math.pow(d, 0.92) * rise - shoulder;
    y += Math.floor(r() * 2);
    top[x] = Math.round(Math.min(baseY, y) / 2) * 2;
  }
  top[cx] = summitY;

  const halfWidthAt = (y: number) => {
    const frac = (y - summitY) / rise;
    return Math.max(2, frac * halfBase * 0.5);
  };
  const turns = Math.max(4, Math.min(7, Math.round(rise / 18)));
  const trail: Array<[number, number]> = [];
  const startY = baseY - 6;
  for (let k = 0; k < turns; k++) {
    const y = Math.round(startY - (k * (startY - summitY - 6)) / turns);
    const side = k % 2 === 0 ? -1 : 1;
    trail.push([Math.round(cx + side * halfWidthAt(y) * 0.75), y]);
  }
  trail.push([cx, summitY + 1]);
  const lengths = [0];
  for (let i = 1; i < trail.length; i++) {
    const [x0, y0] = trail[i - 1]!;
    const [x1, y1] = trail[i]!;
    lengths.push(lengths[i - 1]! + Math.hypot(x1 - x0, y1 - y0));
  }
  return {
    w, h, cx, summitY, baseY, halfBase, top, trail, lengths,
    total: lengths[lengths.length - 1]!,
    snowLine: summitY + rise * 0.22,
    treeLine: summitY + rise * 0.48,
  };
}

/** Point on the trail at fraction t in [0, 1], plus which way it's heading. */
export function trailPoint(l: Layout, t: number): { x: number; y: number; dir: 1 | -1 } {
  const target = Math.min(1, Math.max(0, t)) * l.total;
  for (let i = 1; i < l.trail.length; i++) {
    if (l.lengths[i]! >= target || i === l.trail.length - 1) {
      const [x0, y0] = l.trail[i - 1]!;
      const [x1, y1] = l.trail[i]!;
      const seg = l.lengths[i]! - l.lengths[i - 1]! || 1;
      const f = Math.min(1, (target - l.lengths[i - 1]!) / seg);
      return { x: Math.round(x0 + (x1 - x0) * f), y: Math.round(y0 + (y1 - y0) * f), dir: x1 >= x0 ? 1 : -1 };
    }
  }
  return { x: l.cx, y: l.summitY, dir: 1 };
}

const SKY = ['#040d08', '#06120b', '#08170f', '#0b1e14', '#0e2419'];

/** 4×4 ordered dither: is pixel (x, y) on at this mix (0–1)? */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export function dither(x: number, y: number, mix: number): boolean {
  return mix * 16 > BAYER[(y & 3) * 4 + (x & 3)]! + 0.5;
}

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function paintBackdrop(ctx: CanvasRenderingContext2D, l: Layout): void {
  const { w, h } = l;
  // Sky: a dithered gradient through the SKY colors down to the summit.
  const skyH = Math.max(1, l.summitY + (l.baseY - l.summitY) * 0.5);
  for (let y = 0; y < h; y++) {
    const f = Math.min(1, y / skyH) * (SKY.length - 1);
    const i = Math.min(SKY.length - 2, Math.floor(f));
    const mix = f - i;
    for (let x = 0; x < w; x++) {
      ctx.fillStyle = dither(x, y, mix) ? SKY[i + 1]! : SKY[i]!;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Moon with a dithered halo and craters.
  const mx = Math.round(w * 0.2);
  const my = Math.round(h * 0.13);
  for (let y = -16; y <= 16; y++) {
    for (let x = -16; x <= 16; x++) {
      const d = Math.sqrt(x * x + y * y);
      if (d > 5.2 && d < 16 && dither(mx + x, my + y, 0.42 * (1 - (d - 5) / 11))) {
        ctx.fillStyle = d < 9 ? 'rgba(230, 218, 184, 0.22)' : 'rgba(230, 218, 184, 0.12)';
        ctx.fillRect(mx + x, my + y, 1, 1);
      }
    }
  }
  ctx.fillStyle = '#efe5c6';
  for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26) ctx.fillRect(mx + x, my + y, 1, 1);
  ctx.fillStyle = '#d6c79f';
  for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26 && x + y > 3) ctx.fillRect(mx + x, my + y, 1, 1);
  ctx.fillStyle = '#c4b48a';
  ctx.fillRect(mx - 2, my - 1, 2, 2);
  ctx.fillRect(mx + 2, my + 2, 1, 1);
  ctx.fillRect(mx - 1, my + 3, 1, 1);

  // Three far ridges, lighter and bluer with distance, moonlit rims and snowy peaks.
  const r = rng(1769);
  const ridge = (base: number, amp: number, fill: string, rim: string, freq: number, snow: number) => {
    const phase = r() * 6;
    for (let x = 0; x < w; x++) {
      const y = Math.round(base + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.7 + phase) * amp * 0.45);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, 1, h - y);
      ctx.fillStyle = rim;
      ctx.fillRect(x, y, 1, 1);
      if (y < base - amp * snow) {
        ctx.fillStyle = 'rgba(207, 214, 204, 0.55)';
        ctx.fillRect(x, y, 1, Math.max(1, Math.round(base - amp * snow - y)));
      }
    }
  };
  const span = l.baseY - l.summitY;
  ridge(l.summitY + span * 0.22, 7, '#132a2a', '#24423f', 0.035, 0.7);
  ridge(l.summitY + span * 0.4, 6, '#123026', '#24493a', 0.05, 2);
  ridge(l.summitY + span * 0.62, 5, '#0f281c', '#1d4430', 0.07, 2);

  // Moosilauke: dithered moonlight on the west face, rock specks, shaded snow with sparkle.
  const face = hexToRgb('#1b3f2c');
  const lit = '#1f4730';
  const sr = rng(4802);
  for (let x = 0; x < w; x++) {
    const y = l.top[x]!;
    const westness = Math.max(0, Math.min(1, (l.cx - x) / (l.w * 0.35)));
    for (let yy = y; yy < h; yy++) {
      const depth = (yy - y) / Math.max(1, h - y);
      const on = dither(x, yy, westness * (1 - depth) * 0.7);
      ctx.fillStyle = on ? lit : `rgb(${face[0]}, ${face[1]}, ${face[2]})`;
      ctx.fillRect(x, yy, 1, 1);
    }
    if (sr() < 0.08) {
      ctx.fillStyle = '#14301f';
      ctx.fillRect(x, y + 3 + Math.floor(sr() * Math.max(1, (l.treeLine - y))), 1, 1);
    }
    ctx.fillStyle = x < l.cx ? '#3a6b4c' : '#24513a';
    ctx.fillRect(x, y, 1, 1);
    if (y < l.snowLine) {
      const jag = ((x * 7) % 5) - 2 + ((x * 13) % 3);
      const depthSnow = Math.max(1, Math.round(l.snowLine + jag - y));
      for (let k = 0; k < depthSnow; k++) {
        const shade = x < l.cx ? (dither(x, y + k, (k / depthSnow) * 0.6) ? '#e4e3d6' : '#f4eedd') : dither(x, y + k, 0.3 + k / depthSnow / 3) ? '#bcc6bd' : '#cfd6cc';
        ctx.fillStyle = shade;
        ctx.fillRect(x, y + k, 1, 1);
      }
      if (sr() < 0.05) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, y + 1, 1, 1);
      }
    }
  }

  // Trees below the treeline: two-tone pines that catch the moon on their west side.
  const tr = rng(1911);
  const count = Math.round(w * 1.1);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(tr() * w);
    const yTop = l.top[x] ?? h;
    const y = Math.round(Math.max(yTop + 2, l.treeLine) + tr() * (h - Math.max(yTop, l.treeLine)));
    if (y < yTop + 2 || y > h - 4) continue;
    const far = (y - l.treeLine) / Math.max(1, h - l.treeLine) < 0.3;
    drawSprite(ctx, PINE, x - 2, y - 6, { g: far ? '#163a28' : tr() > 0.5 ? '#0f2a1c' : '#123522', t: '#0a1d13' });
    if (x < l.cx + 10) {
      ctx.fillStyle = far ? '#2c5c42' : '#1f4a33';
      ctx.fillRect(x - 1, y - 4, 1, 1);
      ctx.fillRect(x - 2, y - 2, 1, 1);
    }
  }

  // Valley mist: a thin dithered band above the town.
  const mistY = Math.round(l.baseY - (l.baseY - l.treeLine) * 0.18);
  for (let yy = mistY - 4; yy < mistY + 4; yy++) {
    const m = 1 - Math.abs(yy - mistY) / 4;
    for (let x = 0; x < w; x++) {
      if (dither(x, yy, m * 0.35)) {
        ctx.fillStyle = 'rgba(180, 200, 190, 0.18)';
        ctx.fillRect(x, yy, 1, 1);
      }
    }
  }
  paintTown(ctx, l);

  // Foreground forest along the bottom.
  for (let x = -2; x < w; x += 4) {
    drawSprite(ctx, PINE, x, h - 6 - ((x * 3) % 3), { g: '#08170f', t: '#06120b' });
  }

  // Trail: dotted switchbacks.
  ctx.fillStyle = '#3f8a5f';
  for (let i = 1; i < l.trail.length; i++) {
    const [x0, y0] = l.trail[i - 1]!;
    const [x1, y1] = l.trail[i]!;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s < steps; s += 2) {
      ctx.fillRect(Math.round(x0 + ((x1 - x0) * s) / steps), Math.round(y0 + ((y1 - y0) * s) / steps), 1, 1);
    }
  }
  // Rank markers along the trail.
  for (const t of [0.2, 0.36, 0.5, 0.64]) {
    const p = trailPoint(l, t);
    ctx.fillStyle = '#a97c1f';
    ctx.fillRect(p.x + 2, p.y - 3, 1, 3);
    ctx.fillStyle = '#d9a93e';
    ctx.fillRect(p.x + 2, p.y - 4, 2, 1);
  }
  // The Lodj at the trailhead.
  const [lx, ly] = l.trail[0]!;
  drawSprite(ctx, LODJ, lx - 12, ly - 6, LODJ_PALETTE);
  // Summit sign.
  ctx.fillStyle = '#4a321d';
  ctx.fillRect(l.cx + 2, l.summitY - 6, 1, 6);
  ctx.fillStyle = '#d9a93e';
  ctx.fillRect(l.cx + 3, l.summitY - 6, 4, 2);
}

/** Stars in the sky region, deterministic. */
export function starField(l: Layout): Array<{ x: number; y: number; twinkle: number }> {
  const r = rng(1895);
  const n = Math.round((l.w * l.summitY) / 90);
  const stars: Array<{ x: number; y: number; twinkle: number }> = [];
  for (let i = 0; i < n; i++) {
    const x = Math.floor(r() * l.w);
    const y = Math.floor(r() * l.summitY * 0.95);
    if (y >= (l.top[x] ?? l.h) - 2) continue;
    stars.push({ x, y, twinkle: r() < 0.25 ? r() * Math.PI * 2 : -1 });
  }
  return stars;
}

/**
 * A little town at the foot of the mountain, away from the trailhead:
 * a clock tower, a white hall with a cupola, lit windows, streetlamps.
 * Original shapes, not drawings of real buildings.
 */
function paintTown(ctx: CanvasRenderingContext2D, l: Layout): void {
  const { w, h } = l;
  const ground = h - 5;
  const start = Math.max(l.trail[0]![0] + 14, Math.round(w * 0.58));
  if (w - start < 26) return;
  const px = (x: number, y: number, ww: number, hh: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), ww, hh);
  };
  let x = start;
  // A long white hall with a cupola.
  const hallW = Math.min(30, w - x - 14);
  if (hallW >= 16) {
    px(x, ground - 9, hallW, 9, '#bdb6a1');
    px(x, ground - 10, hallW, 1, '#8d8774');
    for (let i = 2; i < hallW - 2; i += 3) px(x + i, ground - 7, 1, 2, i % 6 === 2 ? '#f2c14e' : '#4e4b40');
    for (let i = 2; i < hallW - 2; i += 3) px(x + i, ground - 4, 1, 2, i % 9 === 5 ? '#f2c14e' : '#4e4b40');
    const cx = x + Math.floor(hallW / 2);
    px(cx - 2, ground - 13, 5, 3, '#d8d1bb');
    px(cx - 1, ground - 15, 3, 2, '#d8d1bb');
    px(cx, ground - 17, 1, 2, '#8d8774');
    x += hallW + 3;
  }
  // A clock tower with a lit face.
  if (w - x >= 9) {
    px(x, ground - 22, 6, 22, '#3a3a33');
    px(x + 1, ground - 26, 4, 4, '#3a3a33');
    px(x + 2, ground - 29, 2, 3, '#3a3a33');
    px(x + 2, ground - 31, 2, 2, '#a97c1f');
    px(x + 2, ground - 19, 2, 2, '#f2c14e');
    for (let yy = ground - 14; yy < ground - 2; yy += 4) px(x + 2, yy, 2, 2, '#f2c14e');
    x += 9;
  }
  // Streetlamps with a soft glow.
  for (let lx = start - 4; lx < w - 2; lx += 11) {
    px(lx, ground - 6, 1, 6, '#2a2a24');
    px(lx - 1, ground - 7, 3, 1, '#f2c14e');
    ctx.fillStyle = 'rgba(242, 193, 78, 0.12)';
    ctx.fillRect(lx - 3, ground - 9, 7, 7);
  }
  px(start - 6, ground, w - start + 6, 5, '#0b1d14');
}
