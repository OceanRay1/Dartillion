/**
 * The live scene behind the game: a tall Moosilauke the camera scrolls up,
 * night giving way to a Sunrike dawn as you gain elevation. Renders at a low
 * internal resolution and scales up with crisp pixels. Static layers are
 * painted once per resize; each frame adds the sky, the camera, the moose and
 * everything that moves.
 */
import { GAME_CONFIG } from '../../../src/engine/config';
import { LANTERN, MOOSE_PAL, PAL, STAR, SUN } from './palette';
import { MOOSE, SPR, drawHero, drawSprite } from './sprites';
import { ZONE_STARTS, buildWorld, makeGeometry, zoneIndex, type Geometry, type World } from './world';

const SUMMIT_FT = GAME_CONFIG.summitFt;
/** How long the moose takes to walk to a new height. Matches the stamp's counter. */
export const CLIMB_MS = 1700;
const CAMERA_PAN_MS = 1500;
const easeInOut = (f: number) => (f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2);
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export type Mood = 'idle' | 'focus' | 'stamp' | 'summit';
export type CameraMode = 'title' | 'follow';

/** One tier threshold drawn across the screen during a climb. */
export interface Guide {
  ft: number;
  color: string;
  hit: boolean;
}

/** Where things are on screen, in CSS pixels, for the DOM overlays. */
export interface SceneView {
  mooseX: number;
  /** Top of the moose sprite. */
  mooseTop: number;
  /** The moose's feet, on the trail. */
  mooseFeet: number;
  /** Elevation the moose is showing right now (it lags the real one while climbing). */
  ft: number;
  zone: number;
  /** Screen y of each zone's start. */
  zoneYs: number[];
  /** Screen y of an elevation, clamped to the summit. */
  yForFt(ft: number): number;
  phaseTitle: boolean;
}

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string }

export class Scene {
  private readonly ctx: CanvasRenderingContext2D;
  private w!: World;
  private g!: Geometry;
  private fromT = 0;
  private toT = 0;
  private climbStart = -1e9;
  private sitUntil = 0;
  private flashUntil = 0;
  private fireworksUntil = 0;
  private nextBurst = 0;
  private headShakeUntil = 0;
  private blinkAt = 2000;
  private lastStep = false;
  private mood: Mood = 'idle';
  private camMode: CameraMode = 'title';
  private camY: number | null = null;
  private camPan: { from: number; start: number } | null = null;
  private guides: Guide[] | null = null;
  private ghostFt: number | null = null;
  private pines: number[] = [];
  private particles: Particle[] = [];
  private flakes: Array<{ x: number; y: number; v: number; d: number }> = [];
  private hikers: Array<{ t: number; v: number }> = [];
  private bus = { x: -40, dir: 1, next: 2500 };
  private geese = { x: -60, y: 20, next: 4000 };
  private jay = { t: -1, next: 9000, from: 0, to: 0 };
  private listeners = new Set<(v: SceneView) => void>();
  private raf = 0;
  private last = performance.now();
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reducedMotion: () => boolean,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas unavailable');
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.resize(), 120);
    });
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- Public API ----------

  setElevation(ft: number, animate: boolean): void {
    const t = clamp01(ft / SUMMIT_FT);
    const now = performance.now();
    this.fromT = animate && !this.reducedMotion() ? this.currentT(now) : t;
    this.toT = t;
    this.climbStart = now;
  }

  setMood(mood: Mood): void {
    this.mood = mood;
  }

  /** 'title' frames the moonlit summit; 'follow' keeps the moose low in frame. Switching pans the camera. */
  setCamera(mode: CameraMode, pan = true): void {
    if (mode === this.camMode) return;
    this.camMode = mode;
    if (pan && this.camY !== null && !this.reducedMotion()) this.camPan = { from: this.camY, start: performance.now() };
    else this.camY = null;
  }

  setGuides(guides: Guide[] | null): void {
    this.guides = guides;
  }

  /** A friend's moose, parked where their challenge link says they finished. */
  setGhost(ft: number | null): void {
    this.ghostFt = ft;
  }

  lonePine(): void {
    this.flashUntil = performance.now() + 700;
    this.pines.push(this.toT);
    const p = this.g.trailAt(this.toT);
    this.burst({ x: p.x, y: p.y - 8 }, ['#ffcf4a', '#fff2b0', '#ffffff'], 36, 1.1);
  }

  puff(): void {
    const p = this.g.trailAt(this.currentT(performance.now()));
    this.burst({ x: p.x, y: p.y - 4 }, ['#f4eedd', '#cfd6cc'], 10, 0.4);
    this.headShakeUntil = performance.now() + 420;
  }

  sit(): void {
    this.sitUntil = performance.now() + 2200;
    this.puff();
  }

  summit(rankId: string): void {
    if (rankId === 'summit_push' || rankId === 'summit') {
      this.fireworksUntil = performance.now() + (rankId === 'summit' ? 6000 : 3500);
      this.nextBurst = 0;
    }
  }

  /** Called every frame with screen positions. Returns an unsubscribe function. */
  onFrame(fn: (v: SceneView) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
  }

  // ---------- Internals ----------

  private pixelSize(): number {
    const narrow = window.innerWidth < 900;
    return Math.max(3, Math.min(6, Math.round(window.innerHeight / (narrow ? 200 : 165))));
  }

  private resize(): void {
    const p = this.pixelSize();
    const W = Math.ceil(window.innerWidth / p);
    const H = Math.ceil(window.innerHeight / p);
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = makeGeometry(W, H, { narrow: window.innerWidth < 900 });
    this.w = buildWorld(this.g);
    this.camY = null;
    this.camPan = null;
    this.hikers = Array.from({ length: 5 }, (_, i) => ({ t: 0.08 + i * 0.19, v: 0.0000035 + Math.random() * 0.000002 }));
    this.flakes = Array.from({ length: Math.round((W * H) / 220) }, (_, i) => ({ x: (i * 37) % W, y: (i * 53) % H, v: 0.06 + ((i * 13) % 10) / 70, d: (i % 7) / 7 }));
  }

  private currentT(now: number): number {
    const f = clamp01((now - this.climbStart) / CLIMB_MS);
    return this.fromT + (this.toT - this.fromT) * easeInOut(f);
  }

  private titleY(): number {
    return -Math.round(this.g.H * (this.g.narrow ? 0.22 : 0.34));
  }

  private followY(t: number): number {
    const { H, WH } = this.g;
    const p = this.g.trailAt(t);
    return Math.max(-H * 0.5, Math.min(WH - H, p.y - H * (this.g.narrow ? 0.8 : 0.79)));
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
    const dt = Math.min(64, now - this.last);
    this.last = now;
    this.draw(now, dt);
  }

  private draw(now: number, dt: number): void {
    const { ctx, w, g } = this;
    const { W, H, WH } = g;
    const rm = this.reducedMotion();
    const t = this.currentT(now);
    const climbing = now - this.climbStart < CLIMB_MS && this.toT !== this.fromT;
    const p = g.trailAt(t);

    // Camera
    const target = this.camMode === 'title' ? this.titleY() : this.followY(t);
    if (this.camPan) {
      const f = clamp01((now - this.camPan.start) / CAMERA_PAN_MS);
      this.camY = this.camPan.from + (target - this.camPan.from) * easeInOut(f);
      if (f >= 1) this.camPan = null;
    } else {
      if (this.camY === null) this.camY = target;
      this.camY += (target - this.camY) * (rm ? 1 : 0.08);
    }
    const camY = Math.round(this.camY);
    const camP = clamp01(1 - camY / (WH - H));
    const dawn = clamp01((t - 0.12) / 0.85);

    // Sky, stars, geese, sun and far ridges (screen space)
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(w.night, 0, 0);
    if (dawn > 0) {
      ctx.globalAlpha = dawn;
      ctx.drawImage(w.dawn, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (dawn < 0.9) {
      ctx.fillStyle = STAR;
      for (const s of w.stars) {
        if (!rm && s.tw >= 0 && Math.sin(now / 500 + s.tw) < -0.3) continue;
        ctx.globalAlpha = (1 - dawn) * (s.tw >= 0 ? 1 : 0.55);
        ctx.fillRect(s.x, s.y, 1, 1);
        if (s.big) {
          ctx.globalAlpha *= 0.6;
          ctx.fillRect(s.x - 1, s.y, 1, 1);
          ctx.fillRect(s.x + 1, s.y, 1, 1);
          ctx.fillRect(s.x, s.y - 1, 1, 1);
          ctx.fillRect(s.x, s.y + 1, 1, 1);
        }
      }
      ctx.globalAlpha = 1;
    }
    this.drawGeese(now, dt, rm);
    const ry = Math.round(H * 0.1 + camP * H * 0.5);
    if (dawn > 0.45) {
      ctx.fillStyle = SUN;
      const sx = Math.round(W * 0.28);
      const sy = ry + Math.round(H * 0.2) - Math.round((dawn - 0.45) * 30);
      for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) if (x * x + y * y <= 66) ctx.fillRect(sx + x, sy + y, 1, 1);
    }
    ctx.drawImage(w.ridges, -8, ry);

    // World space
    ctx.setTransform(1, 0, 0, 1, 0, -camY);
    ctx.drawImage(w.world, 0, 0);
    this.drawAmbient(now, dt, rm, camY);
    this.drawGuides(now, camY);
    for (const pt of this.pines) {
      const q = g.trailAt(pt);
      drawHero(ctx, SPR.pine, Math.round(q.x) + 5, Math.round(q.y) - 7, PAL.lonePine, false, {});
    }
    if (this.ghostFt !== null && this.camMode === 'follow') {
      const q = g.trailAt(this.ghostFt / SUMMIT_FT);
      ctx.globalAlpha = 0.42;
      drawSprite(ctx, MOOSE.stand, Math.round(q.x) - 8, Math.round(q.y) - 15, MOOSE_PAL, q.dir < 0);
      ctx.globalAlpha = 1;
    }

    // The moose
    const step = climbing && Math.floor(now / 130) % 2 === 0;
    if (step !== this.lastStep) {
      this.lastStep = step;
      if (step) this.particles.push({ x: p.x - p.dir * 5, y: p.y, vx: -p.dir * 0.15, vy: -0.12, life: 0, max: 22, color: '#c9c2a8' });
    }
    const frame = now < this.sitUntil ? MOOSE.sit : step ? MOOSE.step : MOOSE.stand;
    let mx = Math.round(p.x) - 8;
    const my = Math.round(p.y) - frame.length + (step ? -1 : 0);
    if (now < this.headShakeUntil && !rm) mx += Math.round(Math.sin(now / 30) * 1.2);
    if (now > this.blinkAt + 140) this.blinkAt = now + 2400 + Math.random() * 2600;
    const pal = now > this.blinkAt ? { ...MOOSE_PAL, e: MOOSE_PAL.b! } : MOOSE_PAL;
    const sway = rm ? 0 : Math.round(Math.sin(now / 400));
    const lx = p.dir < 0 ? mx + 2 : mx + 13;
    const glow = 0.14 + (rm ? 0 : Math.sin(now / 180) * 0.03);
    for (let r = 12; r >= 3; r -= 3) {
      ctx.fillStyle = `rgba(242, 193, 78, ${glow * (1.4 - r / 12)})`;
      ctx.fillRect(lx - r + sway, my + 8 - r, r * 2 + 1, r * 2 + 1);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(mx + 1, Math.round(p.y) + 1, 12, 1);
    ctx.fillRect(mx + 3, Math.round(p.y) + 2, 8, 1);
    drawHero(ctx, frame, mx, my, pal, p.dir < 0);
    this.drawJay(now, dt, rm, p);

    // Particles and fireworks
    this.particles = this.particles.filter((q) => q.life < q.max);
    for (const q of this.particles) {
      q.life += 1;
      q.x += q.vx;
      q.y += q.vy;
      q.vy += 0.02;
      ctx.globalAlpha = 1 - q.life / q.max;
      ctx.fillStyle = q.color;
      ctx.fillRect(Math.round(q.x), Math.round(q.y), 1, 1);
    }
    ctx.globalAlpha = 1;
    if (now < this.fireworksUntil && now > this.nextBurst && !rm) {
      this.nextBurst = now + 380 + Math.random() * 300;
      const colors = [['#d9a93e', '#f2c14e'], ['#6fa77f', '#f4eedd'], ['#7b6bb0', '#e6dab8'], ['#c8553d', '#f2c14e']][Math.floor(Math.random() * 4)]!;
      this.burst({ x: W * 0.5 + (Math.random() - 0.5) * W * 0.6, y: camY + H * (0.12 + Math.random() * 0.3) }, colors, 22, 0.8);
    }

    // Screen space: snow, a shade behind the prompt sign, the Lone Pine flash
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!rm) {
      const wind = 0.05 + camP * 0.35;
      ctx.fillStyle = 'rgba(244, 238, 221, 0.7)';
      // Light flurries in the woods, building toward the ridge, so the forest stays calm behind the UI.
      const visible = Math.round(this.flakes.length * (0.3 + camP * 0.7));
      for (let i = 0; i < visible; i++) {
        const f = this.flakes[i]!;
        f.y += f.v;
        f.x += wind + Math.sin(now / 1200 + f.d * 6) * 0.06;
        if (f.y > H) {
          f.y = -1;
          f.x = Math.random() * W;
        }
        if (f.x > W) f.x = 0;
        ctx.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
    }
    if (this.mood === 'focus') {
      const shade = ctx.createLinearGradient(0, 0, 0, H * 0.6);
      shade.addColorStop(0, 'rgba(3, 9, 6, 0.42)');
      shade.addColorStop(1, 'rgba(3, 9, 6, 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, H * 0.6);
    }
    if (now < this.flashUntil) {
      ctx.fillStyle = `rgba(217, 169, 62, ${0.35 * ((this.flashUntil - now) / 700)})`;
      ctx.fillRect(0, 0, W, H);
    }

    this.publish(t, mx, my, p, camY);
  }

  private drawGeese(now: number, dt: number, rm: boolean): void {
    const gz = this.geese;
    if (rm || now < gz.next) return;
    const { ctx } = this;
    gz.x += dt * 0.012;
    if (gz.x > this.g.W + 40) {
      gz.x = -50;
      gz.y = 8 + Math.random() * this.g.H * 0.22;
      gz.next = now + 16_000 + Math.random() * 12_000;
    }
    ctx.fillStyle = '#0a120e';
    const flap = Math.floor(now / 220) % 2;
    for (let i = 0; i < 7; i++) {
      const k = i === 0 ? 0 : Math.ceil(i / 2);
      const sgn = i % 2 ? 1 : -1;
      const bx = Math.round(gz.x - k * 4);
      const by = Math.round(gz.y + (i ? sgn * k * 2 : 0));
      ctx.fillRect(bx, by, 1, 1);
      ctx.fillRect(bx - 1, by + (flap ? -1 : 1), 1, 1);
      ctx.fillRect(bx + 1, by + (flap ? -1 : 1), 1, 1);
    }
  }

  /** Mist, smoke, wind off the crest, lanterns, the bus, hikers, ravens and the summit flag. */
  private drawAmbient(now: number, dt: number, rm: boolean, camY: number): void {
    const { ctx, w, g } = this;
    if (!rm) {
      for (const wp of w.wisps) {
        wp.x += wp.v * dt;
        if (wp.x > g.W + wp.w) wp.x = -wp.w;
        const y = Math.round(g.yAtElev(wp.e));
        const x = Math.round(wp.x);
        ctx.fillStyle = 'rgba(214, 222, 224, 0.22)';
        ctx.fillRect(x, y, Math.round(wp.w), 2);
        ctx.fillRect(x + 3, y - 1, Math.round(wp.w) - 8, 1);
        ctx.fillStyle = 'rgba(214, 222, 224, 0.12)';
        ctx.fillRect(x - 4, y + 2, Math.round(wp.w) + 6, 1);
      }
      const [sx, sy] = w.smoke;
      for (let i = 0; i < 8; i++) {
        const age = (now / 1000 + i / 8) % 1;
        ctx.fillStyle = `rgba(207, 214, 204, ${0.45 * (1 - age)})`;
        ctx.fillRect(Math.round(sx + Math.sin(age * 5 + i) * 1.5 + age * 6), Math.round(sy - 1 - age * 18), age > 0.5 ? 2 : 1, 1);
      }
      for (let i = 0; i < w.crest.length; i += 2) {
        const [cx, cy] = w.crest[i]!;
        if (cy - camY < -4 || cy - camY > g.H + 4) continue;
        const age = (now / 1400 + i * 0.37) % 1;
        ctx.fillStyle = `rgba(244, 240, 228, ${0.5 * (1 - age)})`;
        ctx.fillRect(Math.round(cx - age * 10), Math.round(cy - 1 - age * 3), age < 0.4 ? 2 : 1, 1);
      }
    }
    for (const [lx, ly] of w.lanterns) {
      const a = 0.16 + (rm ? 0 : Math.sin(now / 260 + lx) * 0.04);
      ctx.fillStyle = `rgba(242, 193, 78, ${a})`;
      ctx.fillRect(lx - 2, ly - 7, 5, 5);
      ctx.fillStyle = `rgba(242, 193, 78, ${a * 0.5})`;
      ctx.fillRect(lx - 4, ly - 9, 9, 9);
    }
    const b = this.bus;
    if (!rm && now > b.next) {
      b.x += dt * 0.025 * b.dir;
      const bx = Math.round(b.x);
      const by = g.roadY - 5;
      ctx.fillStyle = 'rgba(255, 246, 192, 0.16)';
      ctx.fillRect(b.dir > 0 ? bx + 16 : bx - 14, by + 1, 14, 4);
      drawSprite(ctx, SPR.bus, bx, by, PAL.bus, b.dir < 0);
      if ((b.dir > 0 && b.x > g.W + 30) || (b.dir < 0 && b.x < -40)) {
        b.dir *= -1;
        b.next = now + 9000 + Math.random() * 9000;
      }
    }
    const here = this.currentT(now);
    for (const hk of this.hikers) {
      if (!rm) hk.t += hk.v * dt;
      if (hk.t > 1) hk.t = 0.02;
      if (Math.abs(hk.t - here) < 0.015) continue;
      const q = g.trailAt(hk.t);
      const hx = Math.round(q.x);
      const hy = Math.round(q.y);
      ctx.fillStyle = '#120c08';
      ctx.fillRect(hx, hy - 3, 1, 3);
      ctx.fillStyle = '#fff2b0';
      ctx.fillRect(hx + (q.dir > 0 ? 1 : -1), hy - 3, 1, 1);
      ctx.fillStyle = 'rgba(255, 242, 176, 0.18)';
      ctx.fillRect(hx + (q.dir > 0 ? 1 : -4), hy - 4, 4, 3);
    }
    const [fx, fy] = w.flag;
    if (!rm) {
      for (let i = 0; i < 2; i++) {
        const a = now / 1800 + i * Math.PI;
        const rx = Math.round(fx - 8 + Math.cos(a) * 16);
        const rY = Math.round(fy - 8 + Math.sin(a) * 5);
        const up = Math.floor(now / 180 + i) % 2;
        ctx.fillStyle = '#050505';
        ctx.fillRect(rx, rY, 1, 1);
        ctx.fillRect(rx - 1, rY + (up ? -1 : 0), 1, 1);
        ctx.fillRect(rx + 1, rY + (up ? -1 : 0), 1, 1);
      }
    }
    ctx.fillStyle = PAL.sign.P;
    ctx.fillRect(fx - 1, fy, 1, 6);
    for (let x = 0; x < 6; x++) {
      const wv = rm ? 0 : Math.round(Math.sin(now / 120 - x * 0.9));
      ctx.fillStyle = x < 1 ? '#d9a93e' : LANTERN;
      ctx.fillRect(fx + x, fy + wv, 1, 3);
    }
  }

  /** Tier thresholds: a faint dotted guide with short edge ticks; the one you landed on is brighter. */
  private drawGuides(now: number, camY: number): void {
    if (!this.guides) return;
    const { ctx, g } = this;
    const climbing = now - this.climbStart < CLIMB_MS;
    const shown = this.currentT(now);
    for (const gd of this.guides) {
      const e = clamp01(gd.ft / SUMMIT_FT);
      const y = Math.round(g.yAtElev(e));
      if (y - camY < -2 || y - camY > g.H + 2) continue;
      const lit = gd.hit && !climbing;
      ctx.fillStyle = gd.color;
      ctx.globalAlpha = lit ? 0.5 : shown >= e ? 0.24 : 0.14;
      for (let x = 0; x < g.W; x += 3) ctx.fillRect(x, y, 1, 1);
      ctx.globalAlpha = lit ? 1 : 0.7;
      const tick = lit ? 8 : 4;
      ctx.fillRect(0, y, tick, 1);
      ctx.fillRect(g.W - tick, y, tick, 1);
      ctx.globalAlpha = 1;
    }
  }

  /** A gray jay drops in beside the moose now and then, the way they do on White Mountain summits. */
  private drawJay(now: number, dt: number, rm: boolean, p: { x: number; y: number; dir: number }): void {
    const j = this.jay;
    if (!rm && this.mood === 'focus' && j.t < 0 && now > j.next) {
      j.t = 0;
      j.from = -10;
      j.to = p.x + (p.dir > 0 ? -12 : 12);
    }
    if (j.t < 0) return;
    j.t += dt / 2200;
    const f = Math.min(1, j.t);
    const jx = Math.round(j.from + (j.to - j.from) * Math.min(1, f * 1.6));
    const land = f >= 0.62 && f < 0.9;
    const jy = Math.round(p.y - (land ? 3 : 3 + (1 - Math.min(1, f * 1.6)) * 24 + Math.max(0, (f - 0.9) * 120)));
    const flap = !land && Math.floor(now / 90) % 2;
    const { ctx } = this;
    ctx.fillStyle = '#8a9096';
    ctx.fillRect(jx, jy, 3, 2);
    ctx.fillStyle = '#e8eaea';
    ctx.fillRect(jx + 2, jy, 1, 1);
    ctx.fillStyle = '#2a2e30';
    ctx.fillRect(jx + 3, jy, 1, 1);
    ctx.fillStyle = '#6a7076';
    ctx.fillRect(jx - 1, jy + (flap ? -1 : 1), 2, 1);
    if (j.t > 1.1) {
      j.t = -1;
      j.next = now + 12_000 + Math.random() * 10_000;
    }
  }

  private publish(t: number, mx: number, my: number, p: { x: number; y: number }, camY: number): void {
    const css = this.canvas.clientWidth / Math.max(1, this.canvas.width);
    const { g } = this;
    const root = document.documentElement.style;
    root.setProperty('--moose-x', `${Math.round((mx + 8) * css)}px`);
    root.setProperty('--moose-y', `${Math.round((my - camY) * css)}px`);
    if (!this.listeners.size) return;
    const view: SceneView = {
      mooseX: p.x * css,
      mooseTop: (my - camY) * css,
      mooseFeet: (Math.round(p.y) - camY) * css,
      ft: Math.round(t * SUMMIT_FT),
      zone: zoneIndex(t),
      zoneYs: ZONE_STARTS.map((z) => (g.yAtElev(z) - camY) * css),
      yForFt: (ft) => (g.yAtElev(clamp01(ft / SUMMIT_FT)) - camY) * css,
      phaseTitle: this.camMode === 'title',
    };
    for (const fn of this.listeners) fn(view);
  }
}

/**
 * The whole mountain in one frame, with the moose where you finished and the
 * sky as far toward sunrise as you climbed. Used for the share image.
 */
export function paintStill(ctx: CanvasRenderingContext2D, w: number, h: number, elevationFt: number, lonePines: number): void {
  const geom = makeGeometry(w, h, { narrow: true, still: true });
  const world = buildWorld(geom);
  const t = clamp01(elevationFt / SUMMIT_FT);
  const dawn = clamp01((t - 0.12) / 0.85);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(world.night, 0, 0);
  if (dawn > 0) {
    ctx.globalAlpha = dawn;
    ctx.drawImage(world.dawn, 0, 0);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = STAR;
  ctx.globalAlpha = 1 - dawn;
  for (const s of world.stars) ctx.fillRect(s.x, s.y, 1, 1);
  ctx.globalAlpha = 1;
  ctx.drawImage(world.ridges, -8, Math.round(h * 0.52));
  ctx.drawImage(world.world, 0, 0);
  for (let i = 0; i < lonePines; i++) {
    const q = geom.trailAt(Math.max(0, t - 0.04 * (i + 1)));
    drawHero(ctx, SPR.pine, Math.round(q.x) + 5, Math.round(q.y) - 7, PAL.lonePine, false, {});
  }
  const p = geom.trailAt(t);
  drawHero(ctx, MOOSE.stand, Math.round(p.x) - 8, Math.round(p.y) - MOOSE.stand.length, MOOSE_PAL, p.dir < 0);
}
