/**
 * Shapes of the two generated bundles. The public catalog is safe to ship to
 * browsers. The server bank must only ever be imported by server code.
 */
import type { MatchIndex } from '../answers/matcher';
import type { TierId } from '../engine/tiers';

export interface PublicPrompt {
  id: string;
  text: string;
  scope?: string;
  hint?: string;
  family: string;
  shape: string;
}

export interface PublicCatalog {
  version: 1;
  contentHash: string;
  prompts: Record<string, PublicPrompt>;
}

export interface BankAnswer {
  canonical: string;
  detail?: string;
  tier: TierId;
  /** Valid, but never listed in reveals or the answer bank. */
  hidden?: true;
}

export interface RevealSource {
  title: string;
  url: string;
}

export interface BankReveal {
  lonePine: { answerId: string; canonical: string; detail?: string; fact: string; sources: RevealSource[] };
  /** Up to two featurable, verified examples per tier, chosen at build time. */
  samples: Partial<Record<TierId, Array<{ answerId: string; canonical: string }>>>;
}

export interface BankPrompt {
  id: string;
  index: MatchIndex;
  answers: Record<string, BankAnswer>;
  reveal: BankReveal;
  /**
   * Inputs that always miss (compact keys): the prompt's notAnswers plus words
   * from its own question that would otherwise match an answer by accident.
   */
  rejects?: string[];
  /** Reveal lines for specific answers, by answer id. Server-only, so answers never ship to browsers. */
  roasts?: Record<string, string>;
}

export interface ServerBank {
  version: 1;
  contentHash: string;
  launch: string;
  schedule: Array<{ date: string; prompts: string[] }>;
  meta: Record<string, { family: string; shape: string; slots: number[]; status: string }>;
  prompts: Record<string, BankPrompt>;
}
