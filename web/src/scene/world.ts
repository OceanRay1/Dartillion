/**
 * Mount Moosilauke as a tall world the camera scrolls up. Geometry and the
 * static paint are pure functions of the canvas size, so the live scene and
 * the share image draw the same mountain.
 *
 * The mountain is cel-shaded with no dithering: each zone has three tones lit
 * from the west, zone edges follow smooth contours across the full width, and
 * the upper mountain is deliberately lopsided (a jagged east face, a shoulder
 * on the west) so it reads as a place, not a formula.
 */
import { ZONES } from '../landmarks';
import { CLOUD, FAR_RIDGES, PAL, RIM_EAST, RIM_WEST, SKY_DAWN, SKY_NIGHT, TRAIL, TRAIL_CASE, ZONE_TONES } from './palette';
import { DIGITS, SPR, drawSprite, type Sprite } from './sprites';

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
type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as RGB;

/** Fractions of the climb where each zone begins (Lodj woods, spruce-fir, krummholz, ridge, summit cone). */
export const ZONE_STARTS: readonly number[] = ZONES.map((z) => z.fraction);

export interface Geometry {
  W: number;
  H: number;
  /** World height in scene pixels. */
  WH: number;
  peakY: number;
  trailTop: number;
  trailBase: number;
  roadY: number;
  narrow: boolean;
  pts: Array<[number, number]>;
  cxAt(y: number): number;
  /** Half-width of the mountain on the west or east side of its centre line. */
  halfAt(y: number, west: boolean): number;
  inMtn(x: number, y: number): boolean;
  inside(x: number, y: number): boolean;
  /** Elevation fraction at a world row, before the contour wobble. */
  elevAt(y: number): number;
  yAtElev(e: number): number;
  /** The trail at elevation fraction t (0 trailhead, 1 summit). */
  trailAt(t: number): { x: number; y: number; dir: 1 | -1 };
  trailXAt(y: number): number;
}

export function zoneIndex(e: number): number {
  let z = 0;
  for (let i = 0; i < ZONE_STARTS.length; i++) if (e >= ZONE_STARTS[i]!) z = i;
  return z;
}
/** Zone boundaries follow smooth contours, not straight rows. */
const contour = (x: number) => 0.011 * Math.sin(x * 0.07) + 0.006 * Math.sin(x * 0.19 + 1.3);

/**
 * Jagged edge offsets for one side of the upper mountain: a random walk with
 * sharp corners every few rows, strongest near the summit.
 */
function crags(WH: number, peakY: number, seed: number, amp: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(WH);
  let y = peakY;
  let v = 0;
  while (y < WH) {
    const step = 3 + Math.floor(r() * 6);
    const next = (r() - 0.35) * amp;
    for (let k = 0; k < step && y + k < WH; k++) out[y + k] = v + ((next - v) * k) / step;
    v = next;
    y += step;
  }
  for (let yy = peakY; yy < WH; yy++) {
    const u = (yy - peakY) / (WH - peakY);
    out[yy]! *= Math.max(0, 1 - u / 0.55);
  }
  return out;
}

export function makeGeometry(W: number, H: number, opts: { narrow: boolean; still?: boolean }): Geometry {
  const narrow = opts.narrow;
  const WH = opts.still ? H : Math.round(H * 3.35);
  // The share image keeps the top half clear for its headline, so its peak sits at mid-height.
  const peakY = Math.round(opts.still ? H * 0.5 : H * 0.34);
  const trailTop = peakY + 3;
  const trailBase = opts.still ? Math.round(H * 0.92) : WH - Math.round(H * 0.34);
  const roadY = opts.still ? H - 4 : WH - Math.round(H * 0.12);
  const spread = narrow ? 0.8 : 0.62;
  const cxAt = (y: number) => W * 0.5 + Math.sin(y * 0.011) * W * 0.02;
  const westJag = crags(WH, peakY, 1769, 4);
  const eastJag = crags(WH, peakY, 4802, 9);
  const half = (y: number, west: boolean) => {
    if (y < peakY) return -1;
    const u = (y - peakY) / (WH - peakY);
    let hw = 3 + Math.pow(u, 0.62) * W * spread * (1 + 0.05 * Math.sin(u * 22));
    if (west) hw += W * 0.045 * Math.exp(-Math.pow((u - 0.24) / 0.06, 2)) + westJag[y]!; // South Peak shoulder
    else hw += eastJag[y]! - W * 0.03 * Math.exp(-Math.pow((u - 0.12) / 0.025, 2)); // a notch in the east face
    return Math.max(0, hw);
  };
  const hwW = new Float32Array(WH);
  const hwE = new Float32Array(WH);
  for (let y = 0; y < WH; y++) {
    hwW[y] = half(y, true);
    hwE[y] = half(y, false);
  }
  const hill = (x: number) => WH * (opts.still ? 0.86 : 0.62) + Math.sin(x * 0.05) * 6 + Math.sin(x * 0.013) * 10;
  const inMtn = (x: number, y: number) => {
    if (y < 0 || y >= WH) return false;
    const cx = cxAt(y);
    return x < cx ? cx - x <= hwW[y]! : x - cx <= hwE[y]!;
  };
  const inside = (x: number, y: number) => y > hill(x) || inMtn(x, y);
  const elevAt = (y: number) => (trailBase - y) / (trailBase - trailTop);
  const yAtElev = (e: number) => trailBase - e * (trailBase - trailTop);

  // Switchbacks with uneven lengths and widths, tightening above treeline.
  const r = rng(1895);
  const N = 11;
  const ampMax = narrow ? W * 0.28 : Math.min(W * 0.12, H * 0.6);
  const pts: Array<[number, number]> = [];
  for (let k = 0; k <= N; k++) {
    const jitter = k === 0 || k === N ? 0 : (r() - 0.5) * 0.55;
    const y = Math.round(trailBase - ((k + jitter) / N) * (trailBase - trailTop));
    const e = elevAt(y);
    const side = k % 2 === 0 ? 1 : -1;
    const hwHere = Math.min(hwW[y] ?? 0, hwE[y] ?? 0);
    const tight = e > 0.5 ? 0.55 : 1;
    const amp = k === N ? 0 : Math.min(hwHere * 0.55, ampMax * tight * (0.65 + r() * 0.35));
    pts.push([Math.round(cxAt(y) + side * amp), y]);
  }
  const trailXAt = (y: number) => {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]!;
      const [x1, y1] = pts[i]!;
      if (y <= y0 && y >= y1) return x0 + ((x1 - x0) * (y0 - y)) / Math.max(1, y0 - y1);
    }
    return cxAt(y);
  };
  const trailAt = (t: number) => {
    const y = yAtElev(Math.min(1, Math.max(0, t)));
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]!;
      const [x1, y1] = pts[i]!;
      if (y <= y0 && y >= y1) {
        const k = (y0 - y) / Math.max(1, y0 - y1);
        return { x: x0 + (x1 - x0) * k, y, dir: (x1 >= x0 ? 1 : -1) as 1 | -1 };
      }
    }
    const last = pts[pts.length - 1]!;
    return { x: last[0], y: last[1], dir: 1 as const };
  };
  const halfAt = (y: number, west: boolean) => (y < 0 || y >= WH ? -1 : (west ? hwW : hwE)[y]!);
  return { W, H, WH, peakY, trailTop, trailBase, roadY, narrow, pts, cxAt, halfAt, inMtn, inside, elevAt, yAtElev, trailAt, trailXAt };
}

export interface World {
  geom: Geometry;
  /** Terrain and props, W × WH. */
  world: HTMLCanvasElement;
  /** Bare terrain without props; used by tests to check for seams. */
  terrain: HTMLCanvasElement;
  night: HTMLCanvasElement;
  dawn: HTMLCanvasElement;
  ridges: HTMLCanvasElement;
  stars: Array<{ x: number; y: number; tw: number; big: boolean }>;
  wisps: Array<{ e: number; x: number; w: number; v: number }>;
  smoke: [number, number];
  flag: [number, number];
  lanterns: Array<[number, number]>;
  /** Points on the upper silhouette where wind lifts snow off the crest. */
  crest: Array<[number, number]>;
}

/**
 * A jagged rock tor: a peak somewhere along its width, ragged sides, the west
 * face lit and the east face in shade, with a short shadow cast on the ground.
 */
function tor(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, pal: { L: string; m: string; s: string }, r: () => number): void {
  const apex = Math.floor(w * (0.3 + r() * 0.4));
  const second = r() < 0.5 ? Math.floor(w * (0.7 + r() * 0.25)) : -1;
  for (let c = 0; c < w; c++) {
    const main = 1 - Math.abs(c - apex) / (w * 0.62);
    const sub = second >= 0 ? 0.7 - Math.abs(c - second) / (w * 0.35) : 0;
    const colH = Math.max(1, Math.round(h * Math.max(main, sub, 0.12) + (r() - 0.5) * 2.4));
    const top = y - colH;
    const lit = c <= apex;
    ctx.fillStyle = lit ? pal.m : pal.s;
    ctx.fillRect(x + c, top, 1, colH);
    ctx.fillStyle = lit ? pal.L : pal.m;
    ctx.fillRect(x + c, top, 1, 1);
    // A crack or two on the lit face
    if (lit && colH > 4 && r() < 0.25) {
      ctx.fillStyle = pal.s;
      ctx.fillRect(x + c, top + 2 + Math.floor(r() * (colH - 3)), 1, 1);
    }
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fillRect(x + w, y - 1, Math.max(2, Math.round(w / 3)), 1);
}

/** An irregular snow patch, lit on the west half. */
function snowPatch(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, r: () => number, ok: (x: number, y: number) => boolean): void {
  const wob = Array.from({ length: 8 }, () => 0.7 + r() * 0.5);
  for (let y = -ry; y <= ry; y++) {
    for (let x = -rx; x <= rx; x++) {
      const a = Math.atan2(y / ry, x / rx);
      const k = wob[Math.floor(((a + Math.PI) / (2 * Math.PI)) * 8) % 8]!;
      if ((x / rx) ** 2 + (y / ry) ** 2 > k) continue;
      if (!ok(cx + x, cy + y)) continue;
      ctx.fillStyle = x < -rx * 0.2 ? PAL.snow.W : PAL.snow.w;
      ctx.fillRect(cx + x, cy + y, 1, 1);
    }
  }
}

export function buildWorld(geom: Geometry): World {
  const { W, H, WH, peakY, roadY, cxAt, inMtn, inside, elevAt, yAtElev, trailXAt, pts } = geom;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = WH;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, WH);
  const px = img.data;
  const zt = ZONE_TONES.map((z) => [hex(z.s), hex(z.m), hex(z.l)] as const);
  const rimW = hex(RIM_WEST);
  const rimE = hex(RIM_EAST);
  for (let y = 0; y < WH; y++) {
    const cx = cxAt(y);
    const u = Math.max(0, Math.min(1, (y - peakY) / (WH - peakY)));
    for (let x = 0; x < W; x++) {
      if (!inside(x, y)) continue;
      const e = elevAt(y) + contour(x);
      const z = zoneIndex(e);
      // Cel light from the upper west: the terminator slants and wobbles like a real slope.
      const mtn = inMtn(x, y);
      const d = mtn ? (x - cx) / Math.max(1, geom.halfAt(y, x < cx)) : ((x - cx) / (W * 0.6)) * 0.4;
      const t = d - 0.22 * (1 - u) + 0.16 * Math.sin(y * 0.034 + x * 0.004) + 0.09 * Math.sin(y * 0.012 + 2);
      let tone = t < -0.36 ? 2 : t < 0.24 ? 1 : 0;
      // Broken granite ledges on the ridge and summit: a lit top edge with shade under it.
      if (z >= 3) {
        const k = (y + Math.round(3 * Math.sin(x * 0.05 + y * 0.01))) % 11;
        const ledge = Math.sin(x * 0.09 + y * 0.7) + Math.sin(x * 0.035 - y * 0.3) > 1.25;
        if (ledge && k === 0) tone = Math.min(2, tone + 1);
        else if (ledge && k === 1) tone = Math.max(0, tone - 1);
      }
      let cc: RGB | readonly [number, number, number] = zt[z]![tone]!;
      const edge = !inside(x, y - 1) || (!inside(x - 1, y) && x < cx) || (!inside(x + 1, y) && x > cx);
      if (edge && mtn) cc = x < cx ? rimW : rimE;
      const o = (y * W + x) * 4;
      px[o] = cc[0];
      px[o + 1] = cc[1];
      px[o + 2] = cc[2];
      px[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const terrain = document.createElement('canvas');
  terrain.width = W;
  terrain.height = WH;
  terrain.getContext('2d')!.putImageData(img, 0, 0);

  // Props by zone, drawn back to front. Upper zones get hand-placed-looking features.
  const r = rng(4802);
  type Prop = [number, () => void];
  const props: Prop[] = [];
  const nearTrail = (x: number, y: number, pad = 5) => Math.abs(x - trailXAt(y)) < pad;
  const n = Math.round((W * WH) / 11);
  for (let i = 0; i < n; i++) {
    const x = Math.floor(r() * W);
    const y = Math.floor(r() * WH);
    if (y > roadY - 8) continue;
    if (!inside(x, y) || !inside(x - 3, y - 8) || !inside(x + 3, y - 8)) continue;
    const e = elevAt(y) + contour(x);
    if (nearTrail(x, y) && e > -0.03 && e < 1.02) continue;
    const z = zoneIndex(e);
    const q = r();
    const put = (s: Sprite, pal: Record<string, string>) => props.push([y, () => drawSprite(g, s, x - Math.floor(s[0]!.length / 2), y - s.length + 1, pal)]);
    if (z === 0) {
      if (q < 0.3) put(SPR.pine, PAL.pineDark);
      else if (q < 0.74) put(SPR.pine, PAL.pine);
      else if (q < 0.9) put(SPR.round, PAL.pine);
    } else if (z === 1) {
      if (q < 0.006) props.push([y, () => { g.fillStyle = PAL.birch.w; g.fillRect(x, y - 6, 1, 6); g.fillStyle = PAL.birch.k; g.fillRect(x, y - 3, 1, 1); drawSprite(g, ['.Gg', 'GGg'], x - 1, y - 8, PAL.birch); }]);
      else if (q < 0.93) put(q < 0.58 ? SPR.spire : SPR.pine, q < 0.33 ? PAL.pineDark : PAL.spire);
    } else if (z === 2) {
      if (q < 0.09) put(q < 0.045 ? SPR.krumm : SPR.krumm2, PAL.krumm);
      else if (q < 0.15) put(q < 0.12 ? SPR.flag : SPR.flagSmall, PAL.flagTree);
      else if (q < 0.18) put(SPR.boulder, PAL.rock);
      else if (q < 0.186) { const w = 7 + Math.floor(r() * 5); const h = 6 + Math.floor(r() * 5); props.push([y, () => tor(g, x - (w >> 1), y, w, h, PAL.rock, rng(x * 31 + y))]); }
    } else if (z === 3) {
      if (q < 0.022) put(SPR.shelf, PAL.granite);
      else if (q < 0.04) put(SPR.boulder, PAL.granite);
      else if (q < 0.05) put(SPR.flagSmall, PAL.flagTree);
      else if (q < 0.056) { const w = 9 + Math.floor(r() * 9); const h = 7 + Math.floor(r() * 7); props.push([y, () => tor(g, x - (w >> 1), y, w, h, PAL.granite, rng(x * 17 + y))]); }
      else if (q < 0.061 && e > 0.6) { const rx = 6 + Math.floor(r() * 9); const ry = 2 + Math.floor(r() * 2); props.push([y, () => snowPatch(g, x, y, rx, ry, rng(x + y * 7), inMtn)]); }
    } else if (q < 0.03) {
      put(SPR.boulder, PAL.granite);
    } else if (q < 0.036) {
      const w = 6 + Math.floor(r() * 5);
      props.push([y, () => tor(g, x - (w >> 1), y, w, 5 + Math.floor(r() * 3), PAL.granite, rng(x * 7 + y))]);
    }
  }
  props.sort((a, b) => a[0] - b[0]);
  for (const [, draw] of props) draw();

  // The trail: dark casing first, then gold dashes, so it reads on rock, snow and forest.
  const path: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s < steps; s++) path.push([Math.round(x0 + ((x1 - x0) * s) / steps), Math.round(y0 + ((y1 - y0) * s) / steps)]);
  }
  const [sx0, sy0] = pts[0]!;
  for (let y = roadY - 1; y > sy0; y--) path.unshift([sx0, y]);
  g.fillStyle = TRAIL_CASE;
  for (const [x, y] of path) {
    g.fillRect(x - 1, y, 3, 1);
    g.fillRect(x, y - 1, 1, 3);
  }
  g.fillStyle = TRAIL;
  path.forEach(([x, y], i) => {
    if (i % 3 !== 2) g.fillRect(x, y, 1, 1);
  });
  // Cairns mark the trail above treeline, like the real thing.
  const treeline = yAtElev(ZONE_STARTS[2]!);
  for (let i = 0; i < path.length; i += 22) {
    const [x, y] = path[i]!;
    if (y > treeline || y < peakY + 6) continue;
    const side = i % 44 === 0 ? 3 : -7;
    drawSprite(g, SPR.cairn, x + side, y - 3, PAL.granite);
  }
  // Zone posts beside the trail; the margin markers in the UI name them.
  for (const start of ZONE_STARTS.slice(1)) {
    const y = Math.round(yAtElev(start));
    const tx = trailXAt(y);
    const x = Math.round(tx + (tx < cxAt(y) ? 3 : -8));
    drawSprite(g, ['ppppp', 'ppppp', '..p..', '..p..', '..p..'], x, y - 5, PAL.sign);
    g.fillStyle = PAL.sign.y;
    g.fillRect(x + 1, y - 5, 3, 1);
  }

  // Valley floor: the road, foreground pine silhouettes, the Lodj and its lanterns.
  g.fillStyle = '#0b0f0d';
  g.fillRect(0, roadY, W, 5);
  g.fillStyle = '#262b28';
  g.fillRect(0, roadY, W, 1);
  g.fillStyle = '#c9b46a';
  for (let x = 0; x < W; x += 6) g.fillRect(x, roadY + 2, 3, 1);
  g.fillStyle = '#06120b';
  g.fillRect(0, roadY + 5, W, WH - roadY - 5);
  for (let x = -2; x < W; x += 5) drawSprite(g, SPR.pine, x, WH - 7 - ((x * 7) % 3), { G: '#081710', g: '#050f0a', t: '#030906' });
  const lodjX = sx0 + 8;
  const lodjY = roadY - 9;
  drawSprite(g, SPR.lodj, lodjX, lodjY, PAL.lodj);
  const lanterns: Array<[number, number]> = [[sx0 - 3, roadY - 1], [sx0 + 3, roadY - 1]];
  for (const [lx, ly] of lanterns) {
    g.fillStyle = '#2a1d12';
    g.fillRect(lx, ly - 4, 1, 4);
    g.fillStyle = PAL.sign.y;
    g.fillRect(lx, ly - 5, 1, 1);
  }

  // Summit: a big cairn and a routed sign that reads 4802.
  const scx = Math.round(cxAt(peakY));
  const scy = peakY + 2;
  drawSprite(g, ['...L...', '..LLm..', '.LLmm..', '.LLmms.', 'LLLmmss'], scx - 9, scy - 4, PAL.granite);
  const signX = scx + 1;
  const signY = scy - 12;
  g.fillStyle = PAL.sign.P;
  g.fillRect(signX + 2, signY + 7, 1, 6);
  g.fillRect(signX + 14, signY + 7, 1, 6);
  g.fillStyle = PAL.sign.p;
  g.fillRect(signX, signY, 17, 7);
  g.fillStyle = PAL.sign.P;
  g.fillRect(signX, signY + 6, 17, 1);
  [...'4802'].forEach((ch, i) => drawSprite(g, DIGITS[ch]!, signX + 1 + i * 4, signY + 1, { '#': PAL.sign.y }));

  // Where the wind lifts snow: points along the upper silhouette.
  const crest: Array<[number, number]> = [];
  for (let y = peakY; y < yAtElev(ZONE_STARTS[3]!); y += 3) {
    for (let x = 0; x < W; x++) {
      if (inMtn(x, y)) {
        crest.push([x, y]);
        break;
      }
    }
  }

  const r2 = rng(1895);
  const stars = Array.from({ length: Math.round((W * H) / 80) }, () => ({ x: Math.floor(r2() * W), y: Math.floor(r2() * H * 0.8), tw: r2() < 0.3 ? r2() * 6 : -1, big: r2() < 0.04 }));
  const wisps = Array.from({ length: 4 }, (_, i) => ({ e: 0.52 + i * 0.07, x: r2() * W, w: 18 + r2() * 20, v: 0.004 + r2() * 0.004 }));
  return { geom, world: c, terrain, night: sky(W, H, SKY_NIGHT, true), dawn: sky(W, H, SKY_DAWN, false), ridges: ridges(W, H), stars, wisps, smoke: [lodjX + 6, lodjY], flag: [signX + 16, signY - 6], lanterns, crest };
}

/** The sky as stepped horizontal bands, with a ringed moon on the night sky. */
function sky(W: number, H: number, stops: ReadonlyArray<[string, number]>, night: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const cols = stops.map(([h, at]) => [hex(h), at] as const);
  const STEPS = 7;
  for (let y = 0; y < H; y++) {
    const f = y / H;
    let i = 0;
    while (i < cols.length - 2 && f > cols[i + 1]![1]) i++;
    const a = cols[i]!;
    const b = cols[i + 1]!;
    const m = Math.max(0, Math.min(1, (f - a[1]) / (b[1] - a[1])));
    const cc = mix(a[0], b[0], Math.floor(m * STEPS) / STEPS);
    g.fillStyle = `rgb(${cc.join(',')})`;
    g.fillRect(0, y, W, 1);
  }
  if (night) {
    const mx = Math.round(W * 0.18);
    const my = Math.round(H * 0.2);
    for (const [rr, a] of [[12, 0.05], [9, 0.08], [7, 0.12]] as const) {
      g.fillStyle = `rgba(230, 218, 184, ${a})`;
      for (let y = -rr; y <= rr; y++) for (let x = -rr; x <= rr; x++) if (x * x + y * y <= rr * rr) g.fillRect(mx + x, my + y, 1, 1);
    }
    g.fillStyle = '#efe5c6';
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26) g.fillRect(mx + x, my + y, 1, 1);
    g.fillStyle = '#d6c79f';
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26 && x + y > 3) g.fillRect(mx + x, my + y, 1, 1);
    g.fillStyle = '#c4b48a';
    g.fillRect(mx - 2, my - 1, 2, 2);
    g.fillRect(mx + 2, my + 2, 1, 1);
  }
  return c;
}

/** Three distant ranges with lit rims and solid snow caps, over a stepped cloud sea. */
function ridges(W: number, H: number): HTMLCanvasElement {
  const h = Math.round(H * 0.55);
  const c = document.createElement('canvas');
  c.width = W + 16;
  c.height = h;
  const g = c.getContext('2d')!;
  const r = rng(1769);
  const ridge = (base: number, amp: number, col: { fill: string; rim: string }, freq: number, snow: boolean) => {
    const ph = r() * 6;
    for (let x = 0; x < W + 16; x++) {
      const y = Math.round(base + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.7 + ph) * amp * 0.4);
      g.fillStyle = col.fill;
      g.fillRect(x, y, 1, h - y);
      g.fillStyle = col.rim;
      g.fillRect(x, y, 1, 1);
      if (snow && y < base - amp * 0.6) {
        g.fillStyle = '#8e9a98';
        g.fillRect(x, y + 1, 1, 2);
      }
    }
  };
  ridge(h * 0.18, 9, FAR_RIDGES[0], 0.03, true);
  ridge(h * 0.32, 7, FAR_RIDGES[1], 0.045, true);
  ridge(h * 0.46, 6, FAR_RIDGES[2], 0.07, false);
  for (let x = 0; x < W + 16; x++) {
    const top = Math.round(h * 0.6 + Math.sin(x * 0.16) * 1.5 + Math.sin(x * 0.05) * 2);
    g.fillStyle = CLOUD[0];
    g.fillRect(x, top, 1, h - top);
    const top2 = Math.round(h * 0.72 + Math.sin(x * 0.2 + 1) * 1.5);
    g.fillStyle = CLOUD[1];
    g.fillRect(x, top2, 1, h - top2);
  }
  return c;
}
