/**
 * Caps guesses per prompt (40, far more than a person can type in 25
 * seconds) so nobody can script hundreds of answers inside the window. In memory, so it's per server instance: enough to stop
 * casual scripting, not a determined distributed attack.
 */
export interface Limiter {
  /** True if this attempt is allowed. */
  allow(key: string): boolean;
}

export const MAX_ATTEMPTS_PER_PROMPT = 40;

export function createLimiter(maxKeys = 50_000): Limiter {
  const seen = new Map<string, number>();
  return {
    allow(key) {
      const count = seen.get(key) ?? 0;
      if (count >= MAX_ATTEMPTS_PER_PROMPT) return false;
      if (count === 0 && seen.size >= maxKeys) seen.delete(seen.keys().next().value!); // drop the oldest
      seen.set(key, count + 1);
      return true;
    },
  };
}
