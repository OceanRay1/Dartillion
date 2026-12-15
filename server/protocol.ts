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
}

export type AnswerResponse =
  | { kind: 'accepted'; answerId: string; canonical: string; tier: TierId; points: number; corrected: boolean; judged?: boolean }
  | { kind: 'miss' }
  | { kind: 'ambiguous' }
  | { kind: 'invalid'; reason: 'empty' | 'too_long' }
  | { kind: 'late' };

export interface RevealRequest {
  dateKey: string;
  /** One start token per prompt, proving the climb was played through. */
  tokens: string[];
  /** Accepted answer id per prompt, or null on timeout. */
  answers: Array<string | null>;
}

export interface RevealResponse {
  reveals: PromptReveal[];
}

export interface ErrorResponse {
  error: { code: string; message: string };
}
