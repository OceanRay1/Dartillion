import type { AnswerBankView, Distribution } from '../../server/protocol';
/**
 * The climb controller: the engine's state machine plus the network and the
 * clock. No DOM here, so it's tested directly in Node.
 *
 * Guarantees:
 *  - one answer request in flight at a time; extra submits are ignored
 *  - the clock never times out a prompt while an on-time answer is in flight
 *    (up to PENDING_GRACE_MS past the deadline)
 *  - a prompt's start token is fetched before the prompt is shown, so the
 *    player's clock and the server's agree
 *  - every state change is persisted; a refresh resumes via the engine's resume()
 */
import { createGame, resume, snapshot, type Game, type GameState } from '../../src/engine/machine';
import { summarize } from '../../src/engine/scoring';
import type { PromptResult, Verdict } from '../../src/engine/types';
import type { PromptReveal } from '../../src/validate/reveal';
import type { AnswerResponse, TodayResponse } from '../../server/protocol';
import { ApiError, type Api } from './api';
import type { ClimbRecord, StoredProgress } from './storage';

/** How long the clock holds for an on-time answer still being checked (the AI judge can take a few seconds). */
export const PENDING_GRACE_MS = 8_000;

export type Feedback = 'miss' | 'ambiguous' | 'invalid' | 'too_long' | 'network' | 'limit' | null;

export type ClimbEvent =
  | { type: 'change' }
  | { type: 'accepted'; result: PromptResult; corrected: boolean }
  | { type: 'miss' }
  | { type: 'ambiguous' }
  | { type: 'timeout'; result: PromptResult }
  | { type: 'summit'; record: ClimbRecord }
  | { type: 'revealed'; record: ClimbRecord }
  | { type: 'error'; message: string };

export interface ClimbDeps {
  api: Pick<Api, 'start' | 'answer' | 'reveal'>;
  now(): number;
  persist(progress: StoredProgress | null): void;
  saveRecord(record: ClimbRecord): void;
  emit(event: ClimbEvent): void;
}

export interface ClimbInit {
  today: Pick<TodayResponse, 'dateKey' | 'climbNumber' | 'prompts' | 'config'>;
  deviceId: string;
  relaxed: boolean;
  resumeFrom?: StoredProgress | null;
}

export class Climb {
  readonly dateKey: string;
  readonly climbNumber: number;
  readonly prompts: TodayResponse['prompts'];
  readonly relaxed: boolean;
  readonly answerMs: number;

  state: GameState;
  busy: null | 'starting' | 'revealing' = null;
  feedback: Feedback = null;
  error: string | null = null;
  /** True when a typo-tolerant match produced the last accepted answer. */
  lastCorrected = false;
  /** True when the AI judge (not the curated bank) accepted the last answer. */
  lastJudged = false;
  /** The content's own reveal line for the last accepted answer, if it has one. */
  lastRoast: string | null = null;
  /**
   * A typo fix the server wants the player to confirm (Krillion-style): the
   * box now shows `canonical`; submitting it again scores, editing clears it.
   */
  suggestion: { index: number; typed: string; canonical: string } | null = null;
  /** True when a refresh turned the on-screen prompt into a timeout. */
  resumedTimeout = false;
  record: ClimbRecord | null = null;

  private readonly game: Game;
  private readonly config: TodayResponse['config'];
  private readonly tokens: Array<string | null>;
  private pending: { seq: number; index: number; at: number } | null = null;
  private seq = 0;

  constructor(
    private readonly deps: ClimbDeps,
    private readonly init: ClimbInit,
  ) {
    const { today } = init;
    this.dateKey = today.dateKey;
    this.climbNumber = today.climbNumber;
    this.prompts = today.prompts;
    this.config = today.config;
    this.relaxed = init.relaxed;
    this.answerMs = today.config.answerMs + (init.relaxed ? today.config.relaxedExtraMs : 0);
    const options = {
      promptIds: today.prompts.map((p) => p.id),
      readInMs: today.config.readInMs,
      answerMs: this.answerMs,
      // The controller already serializes submits (one in flight at a time), so
      // the machine's time throttle would only drop real answers. Turn it off.
      minSubmitIntervalMs: 0,
    };
    this.game = createGame(options);
    this.tokens = today.prompts.map(() => null);

    const saved = init.resumeFrom;
    if (saved && saved.dateKey === this.dateKey && sameIds(saved.promptIds, options.promptIds)) {
      saved.tokens.forEach((t, i) => (this.tokens[i] = t ?? null));
      this.state = resume(options, saved.saved);
      const before = saved.saved.results.length;
      this.resumedTimeout = saved.saved.inFlight !== null && resultsOf(this.state).length > before;
    } else {
      this.state = this.game.initial;
    }
  }

  /** Call once after construction; finishes a climb that resumed at the summit. */
  async settle(): Promise<void> {
    this.persist();
    if (this.state.phase === 'summit') await this.finish();
  }

  get phase(): GameState['phase'] {
    return this.state.phase;
  }

  get index(): number {
    return 'index' in this.state ? this.state.index : 0;
  }

  get results(): PromptResult[] {
    return resultsOf(this.state);
  }

  get submitting(): boolean {
    return this.pending !== null;
  }

  /** When the in-flight answer was sent, for a "checking" hint. */
  get submittedAt(): number | null {
    return this.pending?.at ?? null;
  }

  get summary() {
    return summarize(this.results, this.prompts.length);
  }

  /** Milliseconds left on the answer clock, or the full window during read-in. */
  timeLeft(now = this.deps.now()): number {
    if (this.state.phase === 'answering') return Math.max(0, this.state.deadline - now);
    return this.answerMs;
  }

  readInLeft(now = this.deps.now()): number {
    return this.state.phase === 'read_in' ? Math.max(0, this.state.endsAt - now) : 0;
  }

  async begin(): Promise<void> {
    if (this.state.phase !== 'trailhead' || this.busy) return;
    if (!(await this.fetchToken(0))) return;
    this.dispatch({ type: 'START', now: this.deps.now() });
  }

  async next(): Promise<void> {
    if (this.state.phase !== 'stamp' || this.busy) return;
    const nextIndex = this.state.index + 1;
    if (nextIndex < this.prompts.length && !(await this.fetchToken(nextIndex))) return;
    this.resumedTimeout = false;
    this.dispatch({ type: 'NEXT', now: this.deps.now() });
    if (this.phase === 'summit') await this.finish();
  }

  async submit(input: string): Promise<'sent' | 'ignored'> {
    const s = this.state;
    if (s.phase !== 'answering' || this.pending) return 'ignored';
    const text = input.trim();
    if (!text) {
      this.setFeedback('invalid');
      return 'ignored';
    }
    if (text.length > this.config.maxInputLength) {
      this.setFeedback('too_long');
      return 'ignored';
    }
    const at = this.deps.now();
    if (at >= s.deadline) {
      this.tick();
      return 'ignored';
    }
    const token = this.tokens[s.index];
    if (!token) {
      this.setFeedback('network');
      return 'ignored';
    }

    const seq = ++this.seq;
    this.pending = { seq, index: s.index, at };
    this.feedback = null;
    this.suggestion = null;
    this.deps.emit({ type: 'change' });

    let res: AnswerResponse;
    try {
      res = await this.deps.api.answer({ token, input: text, confirm: true });
    } catch (e) {
      if (this.pending?.seq === seq) {
        this.pending = null;
        this.setFeedback(e instanceof ApiError && e.status === 429 ? 'limit' : 'network');
      }
      return 'sent';
    }
    if (this.pending?.seq !== seq) return 'sent'; // abandoned after the grace period
    this.pending = null;
    const cur = this.state;
    if (cur.phase !== 'answering' || cur.index !== s.index) return 'sent';

    if (res.kind === 'late') {
      this.dispatch({ type: 'TICK', now: cur.deadline });
      return 'sent';
    }
    if (res.kind === 'suggest') {
      // Not scored yet: the player confirms by submitting the canonical name.
      this.suggestion = { index: s.index, typed: text, canonical: res.canonical };
      this.deps.emit({ type: 'change' });
      return 'sent';
    }
    const verdict: Verdict =
      res.kind === 'accepted'
        ? { kind: 'accepted', answerId: res.answerId, canonical: res.canonical, tier: res.tier, points: res.points }
        : { kind: res.kind };
    if (res.kind === 'accepted') {
      this.lastCorrected = res.corrected;
      this.lastJudged = res.judged === true;
      this.lastRoast = res.roast ?? null;
    }
    this.dispatch({ type: 'SUBMIT', now: at, verdict });
    const after = this.state as GameState;
    if (after.phase === 'answering') {
      this.feedback = res.kind === 'invalid' && res.reason === 'too_long' ? 'too_long' : after.feedback;
      if (res.kind === 'miss') this.deps.emit({ type: 'miss' });
      if (res.kind === 'ambiguous') this.deps.emit({ type: 'ambiguous' });
      this.deps.emit({ type: 'change' });
    }
    return 'sent';
  }

  /** The player edited the box, so the pending typo fix no longer applies. */
  clearSuggestion(): void {
    if (!this.suggestion) return;
    this.suggestion = null;
    this.deps.emit({ type: 'change' });
  }

  /** Drive the clock. Safe to call as often as you like. */
  tick(): void {
    const s = this.state;
    if (s.phase !== 'answering' && s.phase !== 'read_in') return;
    const now = this.deps.now();
    if (s.phase === 'answering' && this.pending) {
      if (now < s.deadline + PENDING_GRACE_MS) {
        if (now >= s.deadline) return; // hold the clock for an on-time answer in flight
      } else {
        this.pending = null; // the server never answered; give up on it
      }
    }
    this.dispatch({ type: 'TICK', now });
  }

  async retryReveal(): Promise<void> {
    if (this.state.phase === 'summit' && !this.busy) await this.fetchReveal();
  }

  private setFeedback(f: Feedback): void {
    this.feedback = f;
    this.deps.emit({ type: 'change' });
  }

  private async fetchToken(index: number): Promise<boolean> {
    if (this.tokens[index]) return true;
    this.busy = 'starting';
    this.error = null;
    this.deps.emit({ type: 'change' });
    try {
      const { token } = await this.deps.api.start({
        dateKey: this.dateKey,
        index,
        deviceId: this.init.deviceId,
        relaxed: this.relaxed,
      });
      this.tokens[index] = token;
      this.persist();
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Connection trouble.';
      this.deps.emit({ type: 'error', message: this.error });
      return false;
    } finally {
      this.busy = null;
      this.deps.emit({ type: 'change' });
    }
  }

  private dispatch(event: Parameters<Game['reduce']>[1]): void {
    const prev = this.state;
    const next = this.game.reduce(prev, event);
    if (next === prev) return;
    this.state = next;
    if (next.phase !== 'answering' || prev.phase !== 'answering') this.suggestion = null;
    if (next.phase === 'answering' && prev.phase !== 'answering') {
      this.feedback = null;
      this.lastCorrected = false;
      this.lastJudged = false;
    }
    if (next.phase === 'stamp' && prev.phase === 'answering') {
      const result = next.results[next.results.length - 1]!;
      if (result.outcome.kind === 'accepted') this.deps.emit({ type: 'accepted', result, corrected: this.lastCorrected });
      else this.deps.emit({ type: 'timeout', result });
    }
    this.persist();
    this.deps.emit({ type: 'change' });
  }

  private persist(): void {
    if (this.state.phase === 'summit') {
      this.deps.persist(null);
      return;
    }
    this.deps.persist({
      dateKey: this.dateKey,
      promptIds: this.prompts.map((p) => p.id),
      relaxed: this.relaxed,
      tokens: [...this.tokens],
      saved: snapshot(this.state),
      prompts: this.prompts,
      climbNumber: this.climbNumber,
    });
  }

  private async finish(): Promise<void> {
    const summary = this.summary;
    this.record = {
      dateKey: this.dateKey,
      climbNumber: this.climbNumber,
      prompts: this.prompts.map((p) => ({ id: p.id, text: p.text })),
      results: this.results,
      total: summary.total,
      maxPoints: summary.maxPoints,
      elevationFt: summary.elevationFt,
      rankId: summary.rank.id,
      relaxed: this.relaxed,
      finishedAt: this.deps.now(),
      reveals: null,
      tokens: [...this.tokens],
    };
    this.deps.saveRecord(this.record);
    this.deps.persist(null);
    this.deps.emit({ type: 'summit', record: this.record });
    await this.fetchReveal();
  }

  private async fetchReveal(): Promise<void> {
    const record = this.record;
    if (!record) return;
    this.busy = 'revealing';
    this.error = null;
    this.deps.emit({ type: 'change' });
    try {
      const reveals = await requestReveal(this.deps.api, record);
      this.record = { ...record, reveals };
      this.deps.saveRecord(this.record);
      this.deps.emit({ type: 'revealed', record: this.record });
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'The reveal didn’t load.';
    } finally {
      this.busy = null;
      this.deps.emit({ type: 'change' });
    }
  }
}

/** Also used to fill in a stored record whose reveal never loaded. */
/** Today's histogram and answer banks, from the last reveal per day. Too big for local storage, so kept in memory. */
export const revealExtras = new Map<string, { banks?: AnswerBankView[]; distribution?: Distribution }>();

export async function requestReveal(api: Pick<Api, 'reveal'>, record: ClimbRecord): Promise<PromptReveal[]> {
  if (record.tokens.some((t) => !t)) throw new ApiError('incomplete', 'This climb can’t show its reveal.', 400);
  const { reveals, banks, distribution } = await api.reveal({
    dateKey: record.dateKey,
    tokens: record.tokens as string[],
    answers: record.results.map((r) => (r.outcome.kind === 'accepted' ? r.outcome.answerId : null)),
  });
  revealExtras.set(record.dateKey, { ...(banks ? { banks } : {}), ...(distribution ? { distribution } : {}) });
  return reveals;
}

function resultsOf(state: GameState): PromptResult[] {
  return state.phase === 'trailhead' ? [] : state.results;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
