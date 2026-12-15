import { GAME_CONFIG, answerWindowMs, type GameConfig } from '../engine/config';

/** Server-side check that a submit arrived inside the answer window plus grace. */
export function isOnTime(input: {
  startedAt: number;
  submittedAt: number;
  relaxed?: boolean;
  config?: GameConfig;
}): boolean {
  const config = input.config ?? GAME_CONFIG;
  const elapsed = input.submittedAt - input.startedAt;
  if (elapsed < 0) return false;
  return elapsed <= answerWindowMs(config, input.relaxed ?? false) + config.networkGraceMs;
}
