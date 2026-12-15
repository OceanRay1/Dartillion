import type { TierId } from '../../src/engine/tiers';
import type { Sound } from './audio';
import type { Scene } from './scene/scene';

/** Sound and scene reactions to game events. */
export interface Effects {
  tap(): void;
  accepted(tier: TierId, elevationFt: number): void;
  miss(): void;
  timeout(): void;
  lowTime(secondsLeft: number): void;
  summit(rankId: string, elevationFt: number): void;
  setElevation(ft: number, animate: boolean): void;
  setMood(mood: 'idle' | 'focus' | 'summit'): void;
}

export const noEffects: Effects = {
  tap() {}, accepted() {}, miss() {}, timeout() {}, lowTime() {}, summit() {},
  setElevation() {}, setMood() {},
};

export function createEffects(scene: Scene | null, sound: Sound): Effects {
  return {
    tap: () => sound.tap(),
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
  };
}
