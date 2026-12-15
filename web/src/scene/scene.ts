/**
 * The live night scene behind the game. Renders at a low internal
 * resolution and scales up with crisp pixels. Static layers are painted once
 * per resize; each frame adds stars, snow, the moose and effects.
 */
import { MOOSE_FRAMES, PALETTE, PINE, drawSprite } from './sprites';
import { layoutFor, paintBackdrop, starField, trailPoint, type Layout } from './terrain';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string }

const SUMMIT_FT = 4802;
const CLIMB_MS = 1700;
const ZOOM_MS = 750;
const easeInOut = (f: number) => (f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2);
const easeOut = (f: number) => 1 - Math.pow(1 - f, 3);

export type Mood = 'idle' | 'focus' | 'stamp' | 'summit';

export class Scene {
  private readonly ctx: CanvasRenderingContext2D;
  private layout!: Layout;
  private backdrop!: HTMLCanvasElement;
  private stars: Array<{ x: number; y: number; twinkle: number }> = [];
  private flakes: Array<{ x: number; y: number; v: number; drift: number }> = [];
  private particles: Particle[] = [];
  private pines: number[] = [];
  private fromT = 0;
  private toT = 0;
  private climbStart = 0;
  private sitUntil = 0;
  private flashUntil = 0;
  private fireworksUntil = 0;
  private nextBurst = 0;
  private mood: Mood = 'idle';
  private zoomFrom = 1;
  private zoomTo = 1;
  private zoomStart = 0;
  private shootingAt = 0;
  private shooting: { x: number; y: number; t: number } | null = null;
  private raf = 0;
  private dirty = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reducedMotion: () => boolean,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas unavailable');
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /** CSS pixels per scene pixel: chunky on phones, still chunky on desktops. */
  private pixelSize(): number {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return Math.max(3, Math.min(6, Math.round(Math.min(vw, vh * 0.75) / 110)));
  }

  private resize(): void {
    const p = this.pixelSize();
    const w = Math.ceil(window.innerWidth / p);
    const h = Math.ceil(window.innerHeight / p);
    this.canvas.width = w;
    this.canvas.height = h;
    this.layout = layoutFor(w, h);
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = w;
    this.backdrop.height = h;
    paintBackdrop(this.backdrop.getContext('2d')!, this.layout);
    this.stars = starField(this.layout);
    const n = Math.round((w * h) / 260);
    this.flakes = Array.from({ length: n }, (_, i) => ({ x: (i * 37) % w, y: (i * 53) % h, v: 0.08 + ((i * 13) % 10) / 60, drift: (i % 7) / 7 }));
    this.dirty = true;
  }

  setElevation(ft: number, animate: boolean): void {
    const t = Math.min(1, Math.max(0, ft / SUMMIT_FT));
    const now = performance.now();
    this.fromT = animate && !this.reducedMotion() ? this.currentT(now) : t;
    this.toT = t;
    this.climbStart = now;
    this.dirty = true;
  }

  setMood(mood: Mood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    // After an answer the camera moves in and follows the moose up the trail.
    const target = mood === 'stamp' ? this.followZoom() : 1;
    const now = performance.now();
    this.zoomFrom = this.reducedMotion() ? target : this.currentZoom(now);
    this.zoomTo = target;
    this.zoomStart = now;
    this.dirty = true;
  }

  private followZoom(): number {
    return 2;
  }

  private currentZoom(now: number): number {
    const f = Math.min(1, (now - this.zoomStart) / ZOOM_MS);
    return this.zoomFrom + (this.zoomTo - this.zoomFrom) * easeOut(f);
  }

  lonePine(): void {
    this.flashUntil = performance.now() + 700;
    this.pines.push(this.toT);
    this.burst(this.moosePoint(this.toT), ['#d9a93e', '#f2c14e', '#f4eedd'], 26);
    this.dirty = true;
  }

  puff(): void {
    const p = this.moosePoint(this.currentT(performance.now()));
    this.burst({ x: p.x, y: p.y - 2 }, ['#f4eedd', '#cfd6cc'], 8, 0.4);
  }

  sit(): void {
    this.sitUntil = performance.now() + 1600;
    this.puff();
  }

  summit(rankId: string): void {
    if (rankId === 'summit_push' || rankId === 'summit') {
      this.fireworksUntil = performance.now() + (rankId === 'summit' ? 6000 : 3500);
      this.nextBurst = 0;
    }
    this.dirty = true;
  }

  private moosePoint(t: number) {
    return trailPoint(this.layout, t);
  }

  private currentT(now: number): number {
    const f = Math.min(1, (now - this.climbStart) / CLIMB_MS);
    // Smooth along the trail; the sprite still steps between walking frames.
    return this.fromT + (this.toT - this.fromT) * easeInOut(f);
  }

  private burst(at: { x: number; y: number }, colors: string[], n: number, speed = 0.9): void {
    if (this.reducedMotion()) return;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const s = speed * (0.4 + Math.random());
      this.particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.3, life: 0, max: 40 + Math.random() * 30, color: colors[i % colors.length]! });
    }
  }

  private loop(now: number): void {
    this.raf = requestAnimationFrame(this.loop);
    const reduced = this.reducedMotion();
    const animating = now - this.zoomStart < ZOOM_MS || now - this.climbStart < CLIMB_MS || now < this.flashUntil || now < this.sitUntil || now < this.fireworksUntil || this.particles.length > 0;
    // With reduced motion, draw only when something changed.
    if (reduced && !this.dirty && !animating) return;
    this.dirty = false;
    this.draw(now, reduced);
  }

  private draw(now: number, reduced: boolean): void {
    const { ctx, layout: l } = this;
    ctx.imageSmoothingEnabled = false;
    const t = this.currentT(now);
    const p = this.moosePoint(t);
    const zoom = this.currentZoom(now);
    if (zoom > 1) {
      // Keep the moose in the open space below the stamp card.
      const vw = l.w / zoom;
      const vh = l.h / zoom;
      const anchorY = l.h > l.w ? 0.72 : 0.62;
      const sx = Math.min(Math.max(p.x - vw / 2, 0), l.w - vw);
      const sy = Math.min(Math.max(p.y - vh * anchorY, 0), l.h - vh);
      // Whole-pixel offsets keep the art crisp while the camera glides.
      this.view = { zoom, ox: Math.round(-sx * zoom), oy: Math.round(-sy * zoom) };
    } else {
      this.view = { zoom: 1, ox: 0, oy: 0 };
    }
    ctx.setTransform(this.view.zoom, 0, 0, this.view.zoom, this.view.ox, this.view.oy);
    ctx.drawImage(this.backdrop, 0, 0);
    if (!reduced) this.drawClouds(now);
    if (!reduced) this.drawAurora(now);

    for (const s of this.stars) {
      const on = s.twinkle < 0 || reduced || Math.sin(now / 600 + s.twinkle) > -0.4;
      if (!on) continue;
      ctx.fillStyle = s.twinkle < 0 ? '#9fb0a2' : '#f4eedd';
      ctx.fillRect(s.x, s.y, 1, 1);
    }

    for (const t of this.pines) {
      const p = this.moosePoint(t);
      drawSprite(ctx, PINE, p.x - 7, p.y - 6, { g: '#d9a93e', t: '#a97c1f' });
    }

    // The moose and its lantern glow.
    const climbing = now - this.climbStart < CLIMB_MS && this.toT !== this.fromT;
    const stepFrame = Math.floor(now / 140) % 2 === 0;
    const sitting = now < this.sitUntil;
    const frame = sitting ? MOOSE_FRAMES.sit : climbing && stepFrame ? MOOSE_FRAMES.step : MOOSE_FRAMES.stand;
    const bob = climbing && stepFrame ? -1 : 0;
    const flip = p.dir < 0;
    const mx = p.x - 8;
    const my = p.y - frame.length + bob;
    const lanternX = flip ? mx + 2 : mx + 13;
    const glow = 0.12 + (reduced ? 0 : Math.sin(now / 180) * 0.03);
    for (let r = 9; r >= 3; r -= 3) {
      ctx.fillStyle = `rgba(242, 193, 78, ${glow * (1.4 - r / 9)})`;
      ctx.fillRect(lanternX - r, my + 8 - r, r * 2 + 1, r * 2 + 1);
    }
    drawSprite(ctx, frame, Math.round(mx), Math.round(my), PALETTE, flip);
    this.publishMoose(p.x, my);

    // Chimney smoke from the Lodj.
    if (!reduced) {
      const [lx, ly] = l.trail[0]!;
      for (let i = 0; i < 6; i++) {
        const age = ((now / 900 + i / 6) % 1);
        const sx = Math.round(lx - 7 + Math.sin(age * 5 + i) * 1.5 + age * 4);
        const sy = Math.round(ly - 9 - age * 14);
        ctx.fillStyle = `rgba(207, 214, 204, ${0.45 * (1 - age)})`;
        ctx.fillRect(sx, sy, age > 0.5 ? 2 : 1, 1);
      }
    }

    // Particles.
    this.particles = this.particles.filter((q) => q.life < q.max);
    for (const q of this.particles) {
      q.life += 1;
      q.x += q.vx;
      q.y += q.vy;
      q.vy += 0.02;
      ctx.fillStyle = q.color;
      ctx.fillRect(Math.round(q.x), Math.round(q.y), 1, 1);
    }

    // Fireworks over the summit.
    if (now < this.fireworksUntil && now > this.nextBurst && !reduced) {
      this.nextBurst = now + 380 + Math.random() * 300;
      const colors = [['#d9a93e', '#f2c14e'], ['#6fa77f', '#f4eedd'], ['#7b6bb0', '#e6dab8'], ['#c8553d', '#f2c14e']][Math.floor(Math.random() * 4)]!;
      this.burst({ x: l.cx + (Math.random() - 0.5) * l.w * 0.5, y: l.summitY * (0.25 + Math.random() * 0.5) }, colors, 22, 0.8);
    }

    // Snowfall.
    if (!reduced) {
      ctx.fillStyle = 'rgba(244, 238, 221, 0.75)';
      for (const f of this.flakes) {
        f.y += f.v;
        f.x += Math.sin(now / 1200 + f.drift * 6) * 0.08;
        if (f.y > l.h) { f.y = -1; f.x = (f.x + 17) % l.w; }
        ctx.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
    }

    if (!reduced) this.drawShootingStar(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Lone Pine flash.
    if (now < this.flashUntil) {
      const a = (this.flashUntil - now) / 700;
      ctx.fillStyle = `rgba(217, 169, 62, ${0.35 * a})`;
      ctx.fillRect(0, 0, l.w, l.h);
    }

    // Dim the sky a touch while answering so the card reads first.
    if (this.mood === 'focus') {
      ctx.fillStyle = 'rgba(4, 12, 8, 0.25)';
      ctx.fillRect(0, 0, l.w, l.h);
    }
  }

  private view = { zoom: 1, ox: 0, oy: 0 };
  private lastPublished = '';

  /** Where the moose is on screen, as CSS variables, for the tier sweep line. */
  private publishMoose(x: number, y: number): void {
    const scale = this.canvas.clientWidth / Math.max(1, this.canvas.width);
    const sx = Math.round((x * this.view.zoom + this.view.ox) * scale);
    const sy = Math.round((y * this.view.zoom + this.view.oy) * scale);
    const key = `${sx},${sy}`;
    if (key === this.lastPublished) return;
    this.lastPublished = key;
    const root = document.documentElement.style;
    root.setProperty('--moose-x', `${sx}px`);
    root.setProperty('--moose-y', `${sy}px`);
  }

  /** Three slow pixel clouds drifting across the upper sky. */
  private drawClouds(now: number): void {
    const { ctx, layout: l } = this;
    for (let i = 0; i < 3; i++) {
      const speed = 0.004 + i * 0.0015;
      const width = 14 + i * 6;
      const x = Math.round(((now * speed + i * l.w * 0.4) % (l.w + width * 2)) - width);
      const y = Math.round(l.h * (0.08 + i * 0.09));
      ctx.fillStyle = i === 0 ? 'rgba(46, 72, 74, 0.55)' : 'rgba(36, 60, 62, 0.5)';
      ctx.fillRect(x, y, width, 2);
      ctx.fillRect(x + 3, y - 1, width - 7, 1);
      ctx.fillRect(x + 5, y - 2, Math.max(2, width - 12), 1);
      ctx.fillStyle = 'rgba(120, 150, 140, 0.25)';
      ctx.fillRect(x + 4, y - 2, Math.max(2, width - 12), 1);
    }
  }

  /** Slow green and violet ribbons across the sky. */
  private drawAurora(now: number): void {
    const { ctx, layout: l } = this;
    const bands: Array<[string, number, number]> = [
      ['rgba(95, 181, 133, 0.16)', 0.2, 0],
      ['rgba(123, 107, 176, 0.13)', 0.29, 2.1],
      ['rgba(95, 181, 133, 0.10)', 0.36, 4.2],
    ];
    for (const [color, base, phase] of bands) {
      ctx.fillStyle = color;
      for (let x = 0; x < l.w; x += 2) {
        const y = Math.round(l.h * base + Math.sin(x * 0.045 + now / 4000 + phase) * 5 + Math.sin(x * 0.11 + now / 2600) * 2);
        const hgt = 4 + Math.round((Math.sin(x * 0.07 + now / 3000 + phase) + 1) * 3);
        if (y + hgt < (l.top[x] ?? l.h)) ctx.fillRect(x, y, 2, hgt);
      }
    }
  }

  private drawShootingStar(now: number): void {
    const { ctx, layout: l } = this;
    if (!this.shooting && now > this.shootingAt) {
      this.shooting = { x: Math.random() * l.w * 0.7, y: Math.random() * l.summitY * 0.4, t: now };
      this.shootingAt = now + 7000 + Math.random() * 9000;
    }
    const s = this.shooting;
    if (!s) return;
    const age = (now - s.t) / 700;
    if (age >= 1) {
      this.shooting = null;
      return;
    }
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = `rgba(244, 238, 221, ${(1 - age) * (1 - i / 6)})`;
      ctx.fillRect(Math.round(s.x + age * 40 - i * 2), Math.round(s.y + age * 14 - i * 0.7), 1, 1);
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
  }
}

/** The same mountain at any size, with the moose placed: used for the share image. */
export function paintStill(ctx: CanvasRenderingContext2D, w: number, h: number, elevationFt: number, lonePines: number): Layout {
  const l = layoutFor(w, h);
  paintBackdrop(ctx, l);
  for (const s of starField(l)) {
    ctx.fillStyle = s.twinkle < 0 ? '#9fb0a2' : '#f4eedd';
    ctx.fillRect(s.x, s.y, 1, 1);
  }
  const t = Math.min(1, elevationFt / SUMMIT_FT);
  for (let i = 0; i < lonePines; i++) {
    const p = trailPoint(l, Math.max(0, t - 0.04 * (i + 1)));
    drawSprite(ctx, PINE, p.x - 7, p.y - 6, { g: '#d9a93e', t: '#a97c1f' });
  }
  const p = trailPoint(l, t);
  drawSprite(ctx, MOOSE_FRAMES.stand, p.x - 8, p.y - MOOSE_FRAMES.stand.length, PALETTE, p.dir < 0);
  return l;
}
