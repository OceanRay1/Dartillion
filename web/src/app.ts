/**
 * Wires the controller, storage, screens and effects together. All game
 * rules live in the engine and the Climb controller; this file only decides
 * what to show.
 */
import type { TodayResponse } from '../../server/protocol';
import { ApiError, type Api } from './api';
import { Climb, requestReveal, type ClimbEvent , revealExtras} from './climb';
import type { Altimeter } from './altimeter';
import type { Effects } from './effects';
import { renderShareImage } from './share-image';
import { copyText, canNativeShare, resultText, shareResult } from './share';
import { howToBody, settingsBody, statsBody } from './sheets';
import type { Topbar } from './shell';
import type { ClimbRecord, Settings, Store, StoredProgress } from './storage';
import { errorScreen, loadingScreen } from './screens/status';
import { promptScreen } from './screens/prompt';
import { stampScreen } from './screens/stamp';
import { summitScreen } from './screens/summit';
import { trailheadScreen } from './screens/trailhead';
import type { Screen } from './screens/types';
import { prefersReducedMotion } from './ui/dom';
import { answerBankBody } from './screens/summit';
import type { Sheet } from './ui/sheet';
import { compareToChallenge, type Challenge } from './share-text';
import { computeStats } from './stats';
import { toast } from './ui/toast';

export interface AppDeps {
  api: Api;
  store: Store;
  stage: HTMLElement;
  root: HTMLElement;
  sheet: Sheet;
  topbar: Topbar;
  effects: Effects;
  altimeter?: Altimeter;
  now?: () => number;
  /** ?date= for local previews; the server ignores it in production. */
  previewDate?: string | null;
  /** From a friend's shared link (?vs=&c=). */
  challenge?: Challenge | null;
}

export class App {
  private today: TodayResponse | null = null;
  private climb: Climb | null = null;
  /** A finished climb being shown (just now, or earlier today). */
  private record: ClimbRecord | null = null;
  private extrasPending = new Set<string>();
  private revealLoading = false;
  private revealError: string | null = null;
  private screen: Screen | null = null;
  private raf = 0;
  private lastLowSecond = -1;
  private readonly now: () => number;

  constructor(private readonly d: AppDeps) {
    this.now = d.now ?? Date.now;
    this.applyMotion(d.store.data.settings);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.climb?.tick();
    });
    // A slow interval keeps the clock honest when animation frames are throttled.
    setInterval(() => this.climb?.tick(), 250);
  }

  async boot(): Promise<void> {
    this.show(loadingScreen());
    this.climb = null;
    this.record = null;
    try {
      this.today = await this.d.api.today(this.d.previewDate ?? undefined);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'no_climb') {
        this.show(errorScreen('No climb yet', err.message, { label: 'Check again', run: () => void this.boot() }));
      } else {
        this.show(errorScreen('Today’s climb didn’t load', err?.message ?? 'Check your connection and try again.', { label: 'Try again', run: () => void this.boot() }));
      }
      return;
    }
    const today = this.today;

    const done = this.d.store.data.records[today.dateKey];
    if (done) {
      this.record = done;
      this.updateMeta(done.elevationFt);
      this.d.effects.setElevation(done.elevationFt, false);
      this.d.effects.setMood('summit');
      this.render();
      if (!done.reveals) void this.loadStoredReveal(done);
      this.startLoop();
      return;
    }

    const progress = this.d.store.data.progress;
    // Only a climb that actually began keeps its own timer setting.
    const started = (p: StoredProgress) => p.saved.results.length > 0 || p.saved.inFlight !== null || p.tokens.some(Boolean);
    const resumeFrom = progress && progress.dateKey === today.dateKey && started(progress) ? progress : null;
    this.climb = this.createClimb(today, resumeFrom?.relaxed ?? this.d.store.data.settings.relaxed, resumeFrom);
    this.d.effects.setElevation(this.climb.summary.elevationFt, false);
    this.updateMeta(this.climb.summary.elevationFt);
    await this.climb.settle();
    this.render();
    this.startLoop();
    if (!this.d.store.data.settings.seenHowTo && this.climb.phase === 'trailhead') {
      // First visit: the trailhead explains the basics inline; mark it seen.
      this.d.store.update((s) => (s.settings.seenHowTo = true));
    }
  }

  private createClimb(today: TodayResponse, relaxed: boolean, resumeFrom: StoredProgress | null): Climb {
    return new Climb(
      {
        api: this.d.api,
        now: this.now,
        persist: (p) => this.d.store.update((s) => (s.progress = p)),
        saveRecord: (r) => this.d.store.update((s) => (s.records[r.dateKey] = r)),
        emit: (e) => this.onClimbEvent(e),
      },
      { today, deviceId: this.d.store.data.deviceId, relaxed, resumeFrom },
    );
  }

  private onClimbEvent(e: ClimbEvent): void {
    const fx = this.d.effects;
    switch (e.type) {
      case 'accepted':
        if (e.result.outcome.kind === 'accepted') fx.accepted(e.result.outcome.tier, this.climb!.summary.elevationFt);
        this.updateMeta(this.climb!.summary.elevationFt);
        this.announce(e.result.outcome.kind === 'accepted' ? `${e.result.outcome.canonical}. ${this.tierLabel(e.result.outcome.tier)}, plus ${e.result.outcome.points}.` : '');
        break;
      case 'miss':
      case 'ambiguous':
        fx.miss();
        break;
      case 'timeout':
        fx.timeout();
        this.announce('Out of time.');
        break;
      case 'summit':
        this.record = e.record;
        fx.summit(e.record.rankId, e.record.elevationFt);
        break;
      case 'revealed':
        this.record = e.record;
        break;
      case 'error':
      case 'change':
        break;
    }
    this.render();
  }

  private streak(): number {
    return this.today ? computeStats(this.d.store.data.records, this.today.dateKey).currentStreak : 0;
  }

  /** A friend's challenge, only when it's for today's climb. */
  private todaysChallenge(): Challenge | null {
    const c = this.d.challenge;
    return c && this.today && c.climbNumber === this.today.climbNumber ? c : null;
  }

  private updateMeta(ft: number): void {
    const n = this.today?.climbNumber;
    this.d.topbar.setMeta(n ? (ft > 0 ? `#${n} · ${ft.toLocaleString('en-US')} ft` : `Climb #${n}`) : '');
  }

  private tierLabel(tier: string): string {
    return tier.replace('_', ' ');
  }

  private announce(text: string): void {
    const live = document.getElementById('live');
    if (live) live.textContent = text;
  }

  private render(): void {
    const today = this.today;
    if (!today) return;
    const climb = this.climb;
    const phase = this.record ? 'summit' : climb?.phase ?? 'trailhead';
    this.d.root.dataset.phase = phase;
    document.documentElement.dataset.phase = phase;
    // The title frames the summit; everything else follows the moose. Switching pans the camera.
    this.d.effects.setCamera(phase === 'trailhead' ? 'title' : 'follow');
    const challenge = this.todaysChallenge();
    this.d.effects.setGhost(challenge && phase !== 'summit' ? challenge.ft : null);
    const results = (this.record?.results ?? climb?.results ?? []).map((r) => (r.outcome.kind === 'accepted' ? r.outcome.tier : 'timeout' as const));
    const playing = phase === 'read_in' || phase === 'answering' || phase === 'stamp';
    this.d.topbar.setProgress(results, playing && climb ? climb.index : null, today.prompts.length);
    this.d.effects.setMood(phase === 'answering' || phase === 'read_in' ? 'focus' : phase === 'stamp' ? 'stamp' : phase === 'summit' ? 'summit' : 'idle');
    this.d.altimeter?.set(climb && !this.record ? climb.summary.elevationFt : this.record?.elevationFt ?? 0, phase === 'stamp');

    const key = this.record
      ? `summit:${this.record.dateKey}`
      : climb!.phase === 'trailhead'
        ? 'trailhead'
        : climb!.phase === 'stamp'
          ? `stamp:${climb!.index}`
          : `prompt:${climb!.index}`;

    if (this.screen?.key === key) {
      this.screen.refresh?.();
      return;
    }
    this.show(this.buildScreen(key));
  }

  private buildScreen(key: string): Screen {
    const today = this.today!;
    const climb = this.climb;
    if (this.record) {
      const record = this.record;
      return summitScreen({
        record,
        nextResetAt: Date.parse(today.nextResetAt),
        canNativeShare: canNativeShare(),
        revealState: () => {
          const r = this.record;
          if (climb && climb.record) return { loading: climb.busy === 'revealing', error: climb.error, reveals: r?.reveals ?? null };
          return { loading: this.revealLoading, error: this.revealError, reveals: r?.reveals ?? null };
        },
        onRetryReveal: () => (climb?.record ? void climb.retryReveal() : void this.loadStoredReveal(record)),
        extras: () => {
          const x = revealExtras.get(record.dateKey);
          // After a reload the histogram and answer banks aren't stored; ask again quietly.
          if (!x && record.reveals && record.tokens.every(Boolean) && !this.extrasPending.has(record.dateKey)) {
            this.extrasPending.add(record.dateKey);
            void requestReveal(this.d.api, record).then(() => this.screen?.refresh?.(), () => undefined);
          }
          return x ?? null;
        },
        onAnswers: (i: number) => {
          const bank = revealExtras.get(record.dateKey)?.banks?.[i];
          const prompt = record.prompts[i];
          if (bank && prompt) this.d.sheet.open(prompt.text, answerBankBody(bank, record.results[i]), () => this.refocus());
        },
        onShare: () => void this.share(),
        onCopy: () => void this.copy(),
        onSaveImage: () => void this.saveImage(),
        onStats: () => this.openStats(),
        onNewDay: () => void this.boot(),
        streak: this.streak(),
        challengeLine: this.todaysChallenge() ? compareToChallenge(record.elevationFt, this.todaysChallenge()!.ft) : null,
      });
    }
    if (key === 'trailhead') {
      return trailheadScreen({
        climbNumber: today.climbNumber,
        promptCount: today.prompts.length,
        answerSeconds: Math.round(climb!.answerMs / 1000),
        firstVisit: !this.d.store.data.settings.seenHowTo,
        relaxed: climb!.relaxed,
        persistent: this.d.store.persistent,
        status: () => ({ busy: climb!.busy === 'starting', error: climb!.error }),
        onStart: () => {
          this.d.effects.tap();
          void climb!.begin();
        },
        onHowTo: () => this.openHowTo(),
        onStats: () => this.openStats(),
        streak: this.streak(),
        nextResetAt: Date.parse(today.nextResetAt),
        challengeLine: this.todaysChallenge()
          ? `A friend reached ${this.todaysChallenge()!.ft.toLocaleString('en-US')} ft on today’s climb. Can you climb higher?`
          : null,
      });
    }
    if (key.startsWith('stamp:')) {
      return stampScreen(climb!, {
        autoAdvance: !prefersReducedMotion(),
        onNext: () => void climb!.next(),
        fx: this.d.effects,
      });
    }
    this.lastLowSecond = -1;
    return promptScreen(climb!, (input) => {
      this.d.effects.tap();
      void climb!.submit(input);
    }, this.d.effects);
  }

  private show(screen: Screen): void {
    this.screen?.destroy?.();
    this.screen = screen;
    const stage = this.d.stage;
    stage.dataset.screen = screen.key.split(':')[0]!;
    screen.el.classList.add('screen--enter');
    // The old card slides away while the new one comes in; the scene never changes.
    const old = [...stage.children].filter((c) => !c.classList.contains('screen--leave')) as HTMLElement[];
    for (const o of old) {
      if (prefersReducedMotion() || !o.classList.contains('screen')) {
        o.remove();
        continue;
      }
      o.classList.add('screen--leave');
      o.setAttribute('aria-hidden', 'true');
      o.inert = true;
      // A leaving screen is only a picture now: it gives up its ids and phase so nothing mistakes it for the live one.
      for (const n of o.querySelectorAll<HTMLElement>('[id]')) n.removeAttribute('id');
      for (const n of o.querySelectorAll<HTMLElement>('[data-phase]')) n.dataset.phase = 'leaving';
      setTimeout(() => o.remove(), Number(o.dataset.leaveMs ?? 260));
    }
    // The live screen goes first, so lookups (#answer, .prompt-card) never land on one that's leaving.
    stage.prepend(screen.el);
    const target = screen.focusTarget?.();
    // Don't yank focus out of an open dialog.
    if (target && !this.d.sheet.isOpen) requestAnimationFrame(() => target.focus({ preventScroll: true }));
    if (screen.key.startsWith('summit')) window.scrollTo({ top: 0 });
  }

  private startLoop(): void {
    cancelAnimationFrame(this.raf);
    const loop = () => {
      const now = this.now();
      const climb = this.climb;
      climb?.tick();
      if (climb?.phase === 'answering') {
        const s = Math.ceil(climb.timeLeft(now) / 1000);
        if (s <= 5 && s > 0 && s !== this.lastLowSecond) {
          this.lastLowSecond = s;
          this.d.effects.lowTime(s);
        }
      }
      this.screen?.frame?.(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private async loadStoredReveal(record: ClimbRecord): Promise<void> {
    this.revealLoading = true;
    this.revealError = null;
    this.render();
    try {
      const reveals = await requestReveal(this.d.api, record);
      const updated = { ...record, reveals };
      this.d.store.update((s) => (s.records[record.dateKey] = updated));
      this.record = updated;
    } catch (e) {
      this.revealError = e instanceof Error ? e.message : 'The reveal didn’t load.';
    } finally {
      this.revealLoading = false;
      this.render();
    }
  }

  private async share(): Promise<void> {
    if (!this.record) return;
    const outcome = await shareResult(this.record, this.streak());
    if (outcome === 'copied') toast('Result copied');
    if (outcome === 'failed') toast('Couldn’t copy. Long-press to select instead.');
  }

  private async copy(): Promise<void> {
    if (!this.record) return;
    toast((await copyText(resultText(this.record, this.streak()))) ? 'Result copied' : 'Couldn’t copy on this browser');
  }

  private async saveImage(): Promise<void> {
    if (!this.record) return;
    try {
      const blob = await renderShareImage(this.record);
      const file = new File([blob], `dartillion-${this.record.climbNumber}.png`, { type: 'image/png' });
      if (canNativeShare() && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text: resultText(this.record, this.streak()) });
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
      toast('Image saved');
    } catch {
      toast('Couldn’t make the image on this browser');
    }
  }

  openHowTo(): void {
    const t = this.today;
    const seconds = Math.round((t?.config.answerMs ?? 25_000) / 1000);
    this.d.sheet.open('How to play', howToBody(seconds, t?.prompts.length ?? 5), () => this.refocus());
    this.d.store.update((s) => (s.settings.seenHowTo = true));
  }

  openStats(): void {
    const key = this.today?.dateKey ?? new Date().toISOString().slice(0, 10);
    this.d.sheet.open('Your stats', statsBody(this.d.store, key), () => this.refocus());
  }

  openSettings(): void {
    const climb = this.climb;
    const locked = Boolean(this.record) || Boolean(climb && climb.phase !== 'trailhead');
    const body = settingsBody(this.d.store.data.settings, {
      relaxedLocked: locked,
      onChange: (patch) => this.updateSettings(patch),
    });
    this.d.sheet.open('Settings', body, () => this.refocus());
  }

  toggleSound(): void {
    this.updateSettings({ sound: !this.d.store.data.settings.sound });
  }

  private updateSettings(patch: Partial<Settings>): void {
    this.d.store.update((s) => Object.assign(s.settings, patch));
    const settings = this.d.store.data.settings;
    this.d.topbar.setSound(settings.sound);
    this.applyMotion(settings);
    // Relaxed timer applies immediately only if today's climb hasn't started.
    if ('relaxed' in patch && this.today && this.climb?.phase === 'trailhead' && !this.record) {
      this.climb = this.createClimb(this.today, settings.relaxed, null);
      this.screen = null;
      void this.climb.settle();
      this.render();
    }
  }

  private applyMotion(settings: Settings): void {
    document.documentElement.classList.toggle('reduce-motion', settings.motion === 'reduce');
  }

  private refocus(): void {
    this.screen?.focusTarget?.()?.focus({ preventScroll: true });
  }
}
