/**
 * The HTTP contract between the client and the answer server. The client
 * imports these as types only; nothing here pulls the answer bank in.
 */
import type { TierId } from '../src/engine/tiers';
import type { PromptReveal } from '../src/validate/reveal';

export interface TodayPrompt {
  id: string;
  text: string;
  scope?: string;
  /** One short line for under the prompt; `scope` is the full rule. */
  hint?: string;
}

export interface ClientConfig {
  promptsPerDay: number;
  readInMs: number;
  answerMs: number;
  relaxedExtraMs: number;
  maxInputLength: number;
  minSubmitIntervalMs: number;
  summitFt: number;
}

export interface TodayResponse {
  dateKey: string;
  climbNumber: number;
  /** ISO instant of the next midnight in Hanover. */
  nextResetAt: string;
  contentHash: string;
  config: ClientConfig;
  prompts: TodayPrompt[];
}

export interface StartRequest {
  dateKey: string;
  index: number;
  deviceId: string;
  relaxed: boolean;
}

export interface StartResponse {
  token: string;
}

export interface AnswerRequest {
  token: string;
  input: string;
  /** Ask before scoring a typo fix: the server answers `suggest` instead. */
  confirm?: boolean;
}

export type AnswerResponse =
  | { kind: 'accepted'; answerId: string; canonical: string; tier: TierId; points: number; corrected: boolean; judged?: boolean; roast?: string }
  | { kind: 'miss' }
  | { kind: 'ambiguous' }
  | { kind: 'invalid'; reason: 'empty' | 'too_long' }
  | { kind: 'late' }
  /** The input would be read as `canonical`; nothing is scored until the player submits it. */
  | { kind: 'suggest'; canonical: string };

export interface RevealRequest {
  dateKey: string;
  /** One start token per prompt, proving the climb was played through. */
  tokens: string[];
  /** Accepted answer id per prompt, or null on timeout. */
  answers: Array<string | null>;
}

export interface AnswerBankView {
  /** Answers per tier, listed tiers only; counts include answers kept out of lists. */
  tiers: Array<{ tier: TierId; count: number; answers: string[] }>;
  total: number;
}

export interface Distribution {
  binSize: number;
  max: number;
  /** Players per bin (estimate plus real climbs), rounded. */
  bins: number[];
  /** Real climbs recorded today. */
  players: number;
  /** Share of today's players below you, 0 to 100. */
  percentile: number;
  points: number;
}

export interface RevealResponse {
  reveals: PromptReveal[];
  banks?: AnswerBankView[];
  distribution?: Distribution;
}

export interface ErrorResponse {
  error: { code: string; message: string };
}
