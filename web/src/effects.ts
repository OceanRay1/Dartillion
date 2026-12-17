import type { TierId } from '../../src/engine/tiers';
import type { Sound } from './audio';
import type { CameraMode, Guide, Mood, Scene, SceneView } from './scene/scene';

/** Sound and scene reactions to game events, plus what the overlays need to track the scene. */
export interface Effects {
  tap(): void;
  key(): void;
  thud(): void;
  zone(): void;
  guide(index: number): void;
  stamp(): void;
  accepted(tier: TierId, elevationFt: number): void;
  miss(): void;
  timeout(): void;
  lowTime(secondsLeft: number): void;
  summit(rankId: string, elevationFt: number): void;
  setElevation(ft: number, animate: boolean): void;
  setMood(mood: Mood): void;
  setCamera(mode: CameraMode, pan?: boolean): void;
  setGuides(guides: Guide[] | null): void;
  setGhost(ft: number | null): void;
  /** Screen positions every frame; returns an unsubscribe function. */
  onFrame(fn: (v: SceneView) => void): () => void;
}

export const noEffects: Effects = {
  tap() {}, key() {}, thud() {}, zone() {}, guide() {}, stamp() {},
  accepted() {}, miss() {}, timeout() {}, lowTime() {}, summit() {},
  setElevation() {}, setMood() {}, setCamera() {}, setGuides() {}, setGhost() {},
  onFrame: () => () => undefined,
};

export function createEffects(scene: Scene | null, sound: Sound): Effects {
  return {
    tap: () => sound.tap(),
    key: () => sound.key(),
    thud: () => sound.thud(),
    zone: () => sound.zone(),
    guide: (i) => sound.guide(i),
    stamp: () => sound.stamp(),
    accepted(tier, ft) {
      sound.accepted(tier);
      scene?.setElevation(ft, true);
      if (tier === 'lone_pine') scene?.lonePine();
    },
    miss() {
      sound.miss();
      scene?.puff();
    },
    timeout() {
      sound.timeout();
      scene?.sit();
    },
    lowTime: (s) => sound.tick(s),
    summit(rankId, ft) {
      scene?.setElevation(ft, false);
      scene?.summit(rankId);
      sound.fanfare(rankId === 'summit' || rankId === 'summit_push');
    },
    setElevation: (ft, animate) => scene?.setElevation(ft, animate),
    setMood: (m) => scene?.setMood(m),
    setCamera: (mode, pan) => scene?.setCamera(mode, pan),
    setGuides: (g) => scene?.setGuides(g),
    setGhost: (ft) => scene?.setGhost(ft),
    onFrame: (fn) => scene?.onFrame(fn) ?? (() => undefined),
  };
}
