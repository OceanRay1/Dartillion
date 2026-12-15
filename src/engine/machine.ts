/**
 * The daily climb as a pure state machine. No timers, no React, no I/O:
 * callers pass the current time in every event, which makes the machine
 * deterministic and trivially testable.
 */
import type { Outcome, PromptResult, Verdict } from './types';

export type Feedback = 'miss' | 'ambiguous' | 'invalid' | null;

export type GameState =
  | { phase: 'trailhead' }
  | { phase: 'read_in'; index: number; results: PromptResult[]; endsAt: number }
  | {
      phase: 'answering';
      index: number;
      results: PromptResult[];
      startedAt: number;
      deadline: number;
      misses: number;
      ambiguous: number;
      feedback: Feedback;
      lastSubmitAt: number | null;
    }
  | { phase: 'stamp'; index: number; results: PromptResult[] }
  | { phase: 'summit'; results: PromptResult[] };

export type GameEvent =
  | { type: 'START'; now: number }
  | { type: 'TICK'; now: number }
  | { type: 'SUBMIT'; now: number; verdict: Verdict }
  | { type: 'NEXT'; now: number };

export interface MachineOptions {
  promptIds: readonly string[];
  readInMs: number;
  /** Answer window including any relaxed-timer extension. */
  answerMs: number;
  /** Submits closer together than this are ignored. 0 disables. */
  minSubmitIntervalMs?: number;
}

export interface Game {
  readonly initial: GameState;
  reduce(state: GameState, event: GameEvent): GameState;
}

export function createGame(options: MachineOptions): Game {
  const { promptIds, readInMs, answerMs } = options;
  const minGap = options.minSubmitIntervalMs ?? 0;
  if (promptIds.length === 0) throw new Error('A climb needs at least one prompt.');
  if (new Set(promptIds).size !== promptIds.length) throw new Error('Prompt IDs must be unique.');

  const promptAt = (index: number): string => {
    const id = promptIds[index];
    if (id === undefined) throw new Error(`No prompt at index ${index}.`);
    return id;
  };

  const openPrompt = (index: number, results: PromptResult[], now: number): GameState =>
    readInMs > 0
      ? { phase: 'read_in', index, results, endsAt: now + readInMs }
      : startAnswering(index, results, now);

  const startAnswering = (index: number, results: PromptResult[], startedAt: number): GameState => ({
    phase: 'answering',
    index,
    results,
    startedAt,
    deadline: startedAt + answerMs,
    misses: 0,
    ambiguous: 0,
    feedback: null,
    lastSubmitAt: null,
  });

  const finishPrompt = (
    state: Extract<GameState, { phase: 'answering' }>,
    outcome: Outcome,
    msToAnswer: number | null,
  ): GameState => ({
    phase: 'stamp',
    index: state.index,
    results: [
      ...state.results,
      {
        promptId: promptAt(state.index),
        outcome,
        misses: state.misses,
        ambiguous: state.ambiguous,
        msToAnswer,
      },
    ],
  });

  const timeOut = (state: Extract<GameState, { phase: 'answering' }>): GameState =>
    finishPrompt(state, { kind: 'timeout' }, null);

  function reduce(state: GameState, event: GameEvent): GameState {
    switch (state.phase) {
      case 'trailhead':
        return event.type === 'START' ? openPrompt(0, [], event.now) : state;

      case 'read_in': {
        if (event.type !== 'TICK' || event.now < state.endsAt) return state;
        // The clock starts when the read-in ends, not when the tick arrives.
        const answering = startAnswering(state.index, state.results, state.endsAt);
        return reduce(answering, event);
      }

      case 'answering': {
        if (event.type === 'TICK') return event.now >= state.deadline ? timeOut(state) : state;
        if (event.type !== 'SUBMIT') return state;
        if (event.now >= state.deadline) return timeOut(state);
        if (state.lastSubmitAt !== null && event.now - state.lastSubmitAt < minGap) return state;

        const base = { ...state, lastSubmitAt: event.now };
        const { verdict } = event;
        switch (verdict.kind) {
          case 'accepted':
            return finishPrompt(
              base,
              {
                kind: 'accepted',
                answerId: verdict.answerId,
                canonical: verdict.canonical,
                tier: verdict.tier,
                points: verdict.points,
              },
              event.now - state.startedAt,
            );
          case 'miss':
            return { ...base, misses: state.misses + 1, feedback: 'miss' };
          case 'ambiguous':
            return { ...base, ambiguous: state.ambiguous + 1, feedback: 'ambiguous' };
          case 'invalid':
            return { ...base, feedback: 'invalid' };
        }
      }

      case 'stamp': {
        if (event.type !== 'NEXT') return state;
        const next = state.index + 1;
        return next < promptIds.length
          ? openPrompt(next, state.results, event.now)
          : { phase: 'summit', results: state.results };
      }

      case 'summit':
        return state;
    }
  }

  return { initial: { phase: 'trailhead' }, reduce };
}

/** What gets saved to the device so a refresh can't buy a second look. */
export interface SavedProgress {
  results: PromptResult[];
  /** Index of the prompt that was on screen, if any. */
  inFlight: number | null;
}

export function snapshot(state: GameState): SavedProgress {
  switch (state.phase) {
    case 'trailhead':
      return { results: [], inFlight: null };
    case 'read_in':
    case 'answering':
      return { results: state.results, inFlight: state.index };
    case 'stamp':
    case 'summit':
      return { results: state.results, inFlight: null };
  }
}

/**
 * Rebuild a state from saved progress. A prompt that was on screen when the
 * page went away is recorded as a timeout.
 */
export function resume(options: MachineOptions, saved: SavedProgress): GameState {
  const { promptIds } = options;
  const results = saved.results.slice(0, promptIds.length);
  if (results.length >= promptIds.length) return { phase: 'summit', results };

  if (saved.inFlight !== null && saved.inFlight === results.length) {
    const promptId = promptIds[results.length]!;
    const withTimeout: PromptResult[] = [
      ...results,
      { promptId, outcome: { kind: 'timeout' }, misses: 0, ambiguous: 0, msToAnswer: null },
    ];
    return withTimeout.length >= promptIds.length
      ? { phase: 'summit', results: withTimeout }
      : { phase: 'stamp', index: withTimeout.length - 1, results: withTimeout };
  }

  if (results.length === 0) return { phase: 'trailhead' };
  return { phase: 'stamp', index: results.length - 1, results };
}
