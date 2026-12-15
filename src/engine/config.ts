/**
 * Every tunable number in the game lives here. Change it here, nowhere else.
 */
export interface GameConfig {
  /** Prompts in each daily climb. */
  readonly promptsPerDay: number;
  /** Time the prompt is shown before the answer clock starts. */
  readonly readInMs: number;
  /** Length of the answer window. */
  readonly answerMs: number;
  /** Extra answer time with the relaxed-timer setting. */
  readonly relaxedExtraMs: number;
  /** Server-side allowance for network latency on a submit. */
  readonly networkGraceMs: number;
  /** Inputs longer than this are rejected as invalid. */
  readonly maxInputLength: number;
  /** Minimum gap between submits from one player. */
  readonly minSubmitIntervalMs: number;
  /** A perfect day lands here. Mount Moosilauke's summit, in feet. */
  readonly summitFt: number;
  /** The daily reset follows midnight in this zone (Hanover's). */
  readonly timeZone: string;
  /** A prompt can't run again until this many days have passed. */
  readonly rerunCooldownDays: number;
  /** Prompts need at least this many answers to be schedulable. */
  readonly minPoolSize: number;
}

export const GAME_CONFIG: GameConfig = Object.freeze({
  promptsPerDay: 5,
  readInMs: 2_000,
  answerMs: 25_000,
  relaxedExtraMs: 15_000,
  networkGraceMs: 2_000,
  maxInputLength: 60,
  minSubmitIntervalMs: 250,
  summitFt: 4_802,
  timeZone: 'America/New_York',
  rerunCooldownDays: 2, // was 180; raise again once the bank has ~75+ prompts
  minPoolSize: 30,
});

export function answerWindowMs(config: GameConfig, relaxed: boolean): number {
  return config.answerMs + (relaxed ? config.relaxedExtraMs : 0);
}
