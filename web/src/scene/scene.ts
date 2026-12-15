/**
 * The live night scene behind the game. Renders at a low internal
 * resolution and scales up with crisp pixels. Static layers are painted once
 * per resize; each frame adds stars, snow, the moose and effects.
 */
import { MOOSE_FRAMES, PALETTE, PINE, drawSprite } from './sprites';
import { layoutFor, paintBackdrop, starField, trailPoint, type Layout } from './terrain';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string }

const SUMMIT_FT = 4802;
const CLIMB_MS = 1100;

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
  private mood: 'idle' | 'focus' | 'summit' = 'idle';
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

  setMood(mood: 'idle' | 'focus' | 'summit'): void {
    if (mood === this.mood) return;
    this.mood = mood;
    this.dirty = true;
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
    // Eight discrete steps: it should feel like a sprite walking, not a tween.
    const stepped = Math.floor(f * 8) / 8;
    return this.fromT + (this.toT - this.fromT) * (f >= 1 ? 1 : stepped);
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
    const animating = now - this.climbStart < CLIMB_MS || now < this.flashUntil || now < this.sitUntil || now < this.fireworksUntil || this.particles.length > 0;
    // With reduced motion, draw only when something changed.
    if (reduced && !this.dirty && !animating) return;
    this.dirty = false;
    this.draw(now, reduced);
  }

  private draw(now: number, reduced: boolean): void {
    const { ctx, layout: l } = this;
    ctx.drawImage(this.backdrop, 0, 0);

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
    const t = this.currentT(now);
    const p = this.moosePoint(t);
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
    drawSprite(ctx, frame, mx, my, PALETTE, flip);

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
