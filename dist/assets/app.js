var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// web/src/api.ts
var ApiError = class extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
  /** Network trouble or a server hiccup: worth retrying. */
  get retryable() {
    return this.status === 0 || this.status >= 500;
  }
};
var TIMEOUT_MS = 8e3;
async function request(path, init, attempts = 1) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const ac = new AbortController();
    const timer2 = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(path, {
        ...init,
        signal: ac.signal,
        headers: { "Content-Type": "application/json", ...init?.headers ?? {} }
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const err = body?.error;
        throw new ApiError(err?.code ?? "http_error", err?.message ?? `The server answered ${res.status}.`, res.status);
      }
      if (body === null) throw new ApiError("bad_response", "The server sent something unreadable.", 502);
      return body;
    } catch (e) {
      last = e instanceof ApiError ? e : new ApiError("network", "Connection trouble. Check your signal and try again.", 0);
      if (!last.retryable) throw last;
      if (attempt + 1 < attempts) await new Promise((r2) => setTimeout(r2, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer2);
    }
  }
  throw last;
}
var post = (path, body, attempts = 1) => request(path, { method: "POST", body: JSON.stringify(body) }, attempts);
var httpApi = {
  today: (date) => request(`/api/today${date ? `?date=${encodeURIComponent(date)}` : ""}`, void 0, 3),
  start: (req) => post("/api/start", req, 2),
  // Answers aren't retried automatically: a retry could land after the clock.
  answer: (req) => post("/api/answer", req, 1),
  reveal: (req) => post("/api/reveal", req, 3)
};

// src/engine/machine.ts
function createGame(options) {
  const { promptIds, readInMs, answerMs } = options;
  const minGap = options.minSubmitIntervalMs ?? 0;
  if (promptIds.length === 0) throw new Error("A climb needs at least one prompt.");
  if (new Set(promptIds).size !== promptIds.length) throw new Error("Prompt IDs must be unique.");
  const promptAt = (index) => {
    const id = promptIds[index];
    if (id === void 0) throw new Error(`No prompt at index ${index}.`);
    return id;
  };
  const openPrompt = (index, results, now) => readInMs > 0 ? { phase: "read_in", index, results, endsAt: now + readInMs } : startAnswering(index, results, now);
  const startAnswering = (index, results, startedAt) => ({
    phase: "answering",
    index,
    results,
    startedAt,
    deadline: startedAt + answerMs,
    misses: 0,
    ambiguous: 0,
    feedback: null,
    lastSubmitAt: null
  });
  const finishPrompt = (state, outcome, msToAnswer) => ({
    phase: "stamp",
    index: state.index,
    results: [
      ...state.results,
      {
        promptId: promptAt(state.index),
        outcome,
        misses: state.misses,
        ambiguous: state.ambiguous,
        msToAnswer
      }
    ]
  });
  const timeOut = (state) => finishPrompt(state, { kind: "timeout" }, null);
  function reduce(state, event) {
    switch (state.phase) {
      case "trailhead":
        return event.type === "START" ? openPrompt(0, [], event.now) : state;
      case "read_in": {
        if (event.type !== "TICK" || event.now < state.endsAt) return state;
        const answering = startAnswering(state.index, state.results, state.endsAt);
        return reduce(answering, event);
      }
      case "answering": {
        if (event.type === "TICK") return event.now >= state.deadline ? timeOut(state) : state;
        if (event.type !== "SUBMIT") return state;
        if (event.now >= state.deadline) return timeOut(state);
        if (state.lastSubmitAt !== null && event.now - state.lastSubmitAt < minGap) return state;
        const base = { ...state, lastSubmitAt: event.now };
        const { verdict } = event;
        switch (verdict.kind) {
          case "accepted":
            return finishPrompt(
              base,
              {
                kind: "accepted",
                answerId: verdict.answerId,
                canonical: verdict.canonical,
                tier: verdict.tier,
                points: verdict.points
              },
              event.now - state.startedAt
            );
          case "miss":
            return { ...base, misses: state.misses + 1, feedback: "miss" };
          case "ambiguous":
            return { ...base, ambiguous: state.ambiguous + 1, feedback: "ambiguous" };
          case "invalid":
            return { ...base, feedback: "invalid" };
        }
      }
      case "stamp": {
        if (event.type !== "NEXT") return state;
        const next = state.index + 1;
        return next < promptIds.length ? openPrompt(next, state.results, event.now) : { phase: "summit", results: state.results };
      }
      case "summit":
        return state;
    }
  }
  return { initial: { phase: "trailhead" }, reduce };
}
function snapshot(state) {
  switch (state.phase) {
    case "trailhead":
      return { results: [], inFlight: null };
    case "read_in":
    case "answering":
      return { results: state.results, inFlight: state.index };
    case "stamp":
    case "summit":
      return { results: state.results, inFlight: null };
  }
}
function resume(options, saved) {
  const { promptIds } = options;
  const results = saved.results.slice(0, promptIds.length);
  if (results.length >= promptIds.length) return { phase: "summit", results };
  if (saved.inFlight !== null && saved.inFlight === results.length) {
    const promptId = promptIds[results.length];
    const withTimeout = [
      ...results,
      { promptId, outcome: { kind: "timeout" }, misses: 0, ambiguous: 0, msToAnswer: null }
    ];
    return withTimeout.length >= promptIds.length ? { phase: "summit", results: withTimeout } : { phase: "stamp", index: withTimeout.length - 1, results: withTimeout };
  }
  if (results.length === 0) return { phase: "trailhead" };
  return { phase: "stamp", index: results.length - 1, results };
}

// src/engine/config.ts
var GAME_CONFIG = Object.freeze({
  promptsPerDay: 5,
  readInMs: 2e3,
  answerMs: 25e3,
  relaxedExtraMs: 15e3,
  networkGraceMs: 2e3,
  maxInputLength: 60,
  minSubmitIntervalMs: 250,
  summitFt: 4802,
  timeZone: "America/New_York",
  rerunCooldownDays: 2,
  // was 180; raise again once the bank has ~75+ prompts
  minPoolSize: 30
});

// src/engine/tiers.ts
var TIER_IDS = ["prospie", "tour_guide", "trippee", "uga", "croo", "lone_pine"];
var TIERS = Object.freeze({
  prospie: {
  id: 'prospie',
  label: 'Prospie',
  points: 10,
  glyph: '\u2581',
  blurb: 'You pronounce it dart-MOUTH.',
  stamp: 'Solid footing.',
  },
  tour_guide: {
    id: 'tour_guide',
    label: 'Tour Guide',
    points: 15,
    glyph: '\u2582',
    blurb: 'A fun fact from your dimensions tour.',
    stamp: 'Every tour group hears that one.',
  },
  trippee: {
    id: 'trippee',
    label: 'Trippee',
    points: 30,
    glyph: '\u2583',
    blurb: 'A few weeks in. No frats yet.',
    stamp: 'Now you\u2019re on the trail.',
  },
  uga: {
    id: 'uga',
    label: 'UGA',
    points: 60,
    glyph: '\u2585',
    blurb: 'Your floor\u2019s UGA. Now we\u2019re talking.',
    stamp: 'UGA-level. Respect.',
  },
  croo: {
    id: 'croo',
    label: 'Croo',
    points: 85,
    glyph: '\u2587',
    blurb: 'The insiders who run Trips. True pulls.',
    stamp: 'Croo-level. Almost nobody knows that.',
  },
  lone_pine: {
    id: 'lone_pine',
    label: 'Lone Pine',
    points: 100,
    glyph: '\u2588',
    blurb: 'You could step in the bonfire unfazed.',
    stamp: 'The Lone Pine. Nobody else is up here.',
  },
});
var TIMEOUT_GLYPH = "\xB7";
var MAX_TIER_POINTS = TIERS.lone_pine.points;
var CLIMB_RANKS = Object.freeze([
  { id: "lodj", label: "Lodj Lounger", minFraction: 0 },
  { id: "sunriker", label: "Sunriker", minFraction: 0.2 },
  { id: "treeline", label: "Above Treeline", minFraction: 0.36 },
  { id: "ridge", label: "Ridge Runner", minFraction: 0.5 },
  { id: "summit_push", label: "Summit Push", minFraction: 0.64 },
  { id: "summit", label: "Summit", minFraction: 1 }
]);
function climbRankFor(total, maxPoints) {
  const fraction = maxPoints <= 0 ? 0 : total / maxPoints;
  let rank = CLIMB_RANKS[0];
  for (const candidate of CLIMB_RANKS) {
    if (fraction + 1e-9 >= candidate.minFraction) rank = candidate;
  }
  return rank;
}

// src/engine/scoring.ts
function maxPointsFor(promptCount) {
  return promptCount * MAX_TIER_POINTS;
}
function elevationFt(total, maxPoints, summitFt = GAME_CONFIG.summitFt) {
  if (maxPoints <= 0) return 0;
  const clamped = Math.min(Math.max(total, 0), maxPoints);
  return Math.round(clamped / maxPoints * summitFt);
}
function summarize(results, promptCount = GAME_CONFIG.promptsPerDay) {
  const maxPoints = maxPointsFor(promptCount);
  let total = 0;
  let lonePines = 0;
  let timeouts = 0;
  let bestTier = null;
  for (const result of results) {
    if (result.outcome.kind === "timeout") {
      timeouts += 1;
      continue;
    }
    total += result.outcome.points;
    if (result.outcome.tier === "lone_pine") lonePines += 1;
    if (bestTier === null || TIERS[result.outcome.tier].points > TIERS[bestTier].points) {
      bestTier = result.outcome.tier;
    }
  }
  return {
    total,
    maxPoints,
    elevationFt: elevationFt(total, maxPoints),
    rank: climbRankFor(total, maxPoints),
    lonePines,
    timeouts,
    bestTier
  };
}
function profileGlyphs(results) {
  return results.map((r2) => r2.outcome.kind === "accepted" ? TIERS[r2.outcome.tier].glyph : TIMEOUT_GLYPH).join("");
}

// web/src/climb.ts
var PENDING_GRACE_MS = 8e3;
var Climb = class {
  constructor(deps, init) {
    this.deps = deps;
    this.init = init;
    __publicField(this, "dateKey");
    __publicField(this, "climbNumber");
    __publicField(this, "prompts");
    __publicField(this, "relaxed");
    __publicField(this, "answerMs");
    __publicField(this, "state");
    __publicField(this, "busy", null);
    __publicField(this, "feedback", null);
    __publicField(this, "error", null);
    /** True when a typo-tolerant match produced the last accepted answer. */
    __publicField(this, "lastCorrected", false);
    /** True when the AI judge (not the curated bank) accepted the last answer. */
    __publicField(this, "lastJudged", false);
    /** The content's own reveal line for the last accepted answer, if it has one. */
    __publicField(this, "lastRoast", null);
    /**
     * A typo fix the server wants the player to confirm (Krillion-style): the
     * box now shows `canonical`; submitting it again scores, editing clears it.
     */
    __publicField(this, "suggestion", null);
    /** True when a refresh turned the on-screen prompt into a timeout. */
    __publicField(this, "resumedTimeout", false);
    __publicField(this, "record", null);
    __publicField(this, "game");
    __publicField(this, "config");
    __publicField(this, "tokens");
    __publicField(this, "pending", null);
    __publicField(this, "seq", 0);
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
      minSubmitIntervalMs: 0
    };
    this.game = createGame(options);
    this.tokens = today.prompts.map(() => null);
    const saved = init.resumeFrom;
    if (saved && saved.dateKey === this.dateKey && sameIds(saved.promptIds, options.promptIds)) {
      saved.tokens.forEach((t, i) => this.tokens[i] = t ?? null);
      this.state = resume(options, saved.saved);
      const before = saved.saved.results.length;
      this.resumedTimeout = saved.saved.inFlight !== null && resultsOf(this.state).length > before;
    } else {
      this.state = this.game.initial;
    }
  }
  /** Call once after construction; finishes a climb that resumed at the summit. */
  async settle() {
    this.persist();
    if (this.state.phase === "summit") await this.finish();
  }
  get phase() {
    return this.state.phase;
  }
  get index() {
    return "index" in this.state ? this.state.index : 0;
  }
  get results() {
    return resultsOf(this.state);
  }
  get submitting() {
    return this.pending !== null;
  }
  /** When the in-flight answer was sent, for a "checking" hint. */
  get submittedAt() {
    return this.pending?.at ?? null;
  }
  get summary() {
    return summarize(this.results, this.prompts.length);
  }
  /** Milliseconds left on the answer clock, or the full window during read-in. */
  timeLeft(now = this.deps.now()) {
    if (this.state.phase === "answering") return Math.max(0, this.state.deadline - now);
    return this.answerMs;
  }
  readInLeft(now = this.deps.now()) {
    return this.state.phase === "read_in" ? Math.max(0, this.state.endsAt - now) : 0;
  }
  async begin() {
    if (this.state.phase !== "trailhead" || this.busy) return;
    if (!await this.fetchToken(0)) return;
    this.dispatch({ type: "START", now: this.deps.now() });
  }
  async next() {
    if (this.state.phase !== "stamp" || this.busy) return;
    const nextIndex = this.state.index + 1;
    if (nextIndex < this.prompts.length && !await this.fetchToken(nextIndex)) return;
    this.resumedTimeout = false;
    this.dispatch({ type: "NEXT", now: this.deps.now() });
    if (this.phase === "summit") await this.finish();
  }
  async submit(input) {
    const s = this.state;
    if (s.phase !== "answering" || this.pending) return "ignored";
    const text = input.trim();
    if (!text) {
      this.setFeedback("invalid");
      return "ignored";
    }
    if (text.length > this.config.maxInputLength) {
      this.setFeedback("too_long");
      return "ignored";
    }
    const at = this.deps.now();
    if (at >= s.deadline) {
      this.tick();
      return "ignored";
    }
    const token = this.tokens[s.index];
    if (!token) {
      this.setFeedback("network");
      return "ignored";
    }
    const seq = ++this.seq;
    this.pending = { seq, index: s.index, at };
    this.feedback = null;
    this.suggestion = null;
    this.deps.emit({ type: "change" });
    let res;
    try {
      res = await this.deps.api.answer({ token, input: text, confirm: true });
    } catch (e) {
      if (this.pending?.seq === seq) {
        this.pending = null;
        this.setFeedback(e instanceof ApiError && e.status === 429 ? "limit" : "network");
      }
      return "sent";
    }
    if (this.pending?.seq !== seq) return "sent";
    this.pending = null;
    const cur = this.state;
    if (cur.phase !== "answering" || cur.index !== s.index) return "sent";
    if (res.kind === "late") {
      this.dispatch({ type: "TICK", now: cur.deadline });
      return "sent";
    }
    if (res.kind === "suggest") {
      this.suggestion = { index: s.index, typed: text, canonical: res.canonical };
      this.deps.emit({ type: "change" });
      return "sent";
    }
    const verdict = res.kind === "accepted" ? { kind: "accepted", answerId: res.answerId, canonical: res.canonical, tier: res.tier, points: res.points } : { kind: res.kind };
    if (res.kind === "accepted") {
      this.lastCorrected = res.corrected;
      this.lastJudged = res.judged === true;
      this.lastRoast = res.roast ?? null;
    }
    this.dispatch({ type: "SUBMIT", now: at, verdict });
    const after = this.state;
    if (after.phase === "answering") {
      this.feedback = res.kind === "invalid" && res.reason === "too_long" ? "too_long" : after.feedback;
      if (res.kind === "miss") this.deps.emit({ type: "miss" });
      if (res.kind === "ambiguous") this.deps.emit({ type: "ambiguous" });
      this.deps.emit({ type: "change" });
    }
    return "sent";
  }
  /** The player edited the box, so the pending typo fix no longer applies. */
  clearSuggestion() {
    if (!this.suggestion) return;
    this.suggestion = null;
    this.deps.emit({ type: "change" });
  }
  /** Drive the clock. Safe to call as often as you like. */
  tick() {
    const s = this.state;
    if (s.phase !== "answering" && s.phase !== "read_in") return;
    const now = this.deps.now();
    if (s.phase === "answering" && this.pending) {
      if (now < s.deadline + PENDING_GRACE_MS) {
        if (now >= s.deadline) return;
      } else {
        this.pending = null;
      }
    }
    this.dispatch({ type: "TICK", now });
  }
  async retryReveal() {
    if (this.state.phase === "summit" && !this.busy) await this.fetchReveal();
  }
  setFeedback(f) {
    this.feedback = f;
    this.deps.emit({ type: "change" });
  }
  async fetchToken(index) {
    if (this.tokens[index]) return true;
    this.busy = "starting";
    this.error = null;
    this.deps.emit({ type: "change" });
    try {
      const { token } = await this.deps.api.start({
        dateKey: this.dateKey,
        index,
        deviceId: this.init.deviceId,
        relaxed: this.relaxed
      });
      this.tokens[index] = token;
      this.persist();
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : "Connection trouble.";
      this.deps.emit({ type: "error", message: this.error });
      return false;
    } finally {
      this.busy = null;
      this.deps.emit({ type: "change" });
    }
  }
  dispatch(event) {
    const prev = this.state;
    const next = this.game.reduce(prev, event);
    if (next === prev) return;
    this.state = next;
    if (next.phase !== "answering" || prev.phase !== "answering") this.suggestion = null;
    if (next.phase === "answering" && prev.phase !== "answering") {
      this.feedback = null;
      this.lastCorrected = false;
      this.lastJudged = false;
    }
    if (next.phase === "stamp" && prev.phase === "answering") {
      const result = next.results[next.results.length - 1];
      if (result.outcome.kind === "accepted") this.deps.emit({ type: "accepted", result, corrected: this.lastCorrected });
      else this.deps.emit({ type: "timeout", result });
    }
    this.persist();
    this.deps.emit({ type: "change" });
  }
  persist() {
    if (this.state.phase === "summit") {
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
      climbNumber: this.climbNumber
    });
  }
  async finish() {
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
      tokens: [...this.tokens]
    };
    this.deps.saveRecord(this.record);
    this.deps.persist(null);
    this.deps.emit({ type: "summit", record: this.record });
    await this.fetchReveal();
  }
  async fetchReveal() {
    const record = this.record;
    if (!record) return;
    this.busy = "revealing";
    this.error = null;
    this.deps.emit({ type: "change" });
    try {
      const reveals = await requestReveal(this.deps.api, record);
      this.record = { ...record, reveals };
      this.deps.saveRecord(this.record);
      this.deps.emit({ type: "revealed", record: this.record });
    } catch (e) {
      this.error = e instanceof Error ? e.message : "The reveal didn\u2019t load.";
    } finally {
      this.busy = null;
      this.deps.emit({ type: "change" });
    }
  }
};
var revealExtras = /* @__PURE__ */ new Map();
async function requestReveal(api, record) {
  if (record.tokens.some((t) => !t)) throw new ApiError("incomplete", "This climb can\u2019t show its reveal.", 400);
  const { reveals, banks, distribution } = await api.reveal({
    dateKey: record.dateKey,
    tokens: record.tokens,
    answers: record.results.map((r2) => r2.outcome.kind === "accepted" ? r2.outcome.answerId : null)
  });
  revealExtras.set(record.dateKey, { ...banks ? { banks } : {}, ...distribution ? { distribution } : {} });
  return reveals;
}
function resultsOf(state) {
  return state.phase === "trailhead" ? [] : state.results;
}
function sameIds(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// web/src/scene/palette.ts
var ZONE_TONES = [
  { s: "#0b1b14", m: "#10251b", l: "#152f20" },
  { s: "#09170f", m: "#0d2016", l: "#122a1c" },
  { s: "#1b2c25", m: "#25392e", l: "#334a39" },
  { s: "#26333c", m: "#36454e", l: "#566066" },
  { s: "#6f8190", m: "#98a7b0", l: "#d2cdc0" }
];
var RIM_WEST = "#d79a5a";
var RIM_EAST = "#47606f";
var SKY_NIGHT = [["#030a07", 0], ["#06140d", 0.5], ["#0b2117", 1]];
var SKY_DAWN = [["#1a1840", 0], ["#4a2a5a", 0.34], ["#b5554a", 0.66], ["#f2a65a", 0.84], ["#ffd58a", 1]];
var FAR_RIDGES = [
  { fill: "#22343a", rim: "#3c5258" },
  { fill: "#1a2a30", rim: "#30454a" },
  { fill: "#132228", rim: "#24383c" }
];
var CLOUD = ["#9fa9a6", "#c3cac5"];
var SUN = "#ffd27a";
var STAR = "#f4eedd";
var TRAIL = "#f0c25a";
var TRAIL_CASE = "#140d07";
var LANTERN = "#f2c14e";
var PAL = {
  // Forest tones sit close together on purpose: fewer bright specks behind the UI.
  pine: { G: "#183522", g: "#0f2419", t: "#07130d" },
  pineDark: { G: "#0c1e15", g: "#08150e", t: "#050d09" },
  spire: { G: "#15321f", g: "#0b1f15", t: "#06110b" },
  birch: { w: "#b9b3a2", k: "#1a1a14", G: "#22452e", g: "#163424" },
  krumm: { G: "#3f6146", g: "#25392e", t: "#1b2c25" },
  flagTree: { G: "#2f5338", g: "#1c3426", t: "#2a1d12" },
  rock: { L: "#9aa09a", m: "#6c726c", s: "#424843" },
  granite: { L: "#7d878a", m: "#566066", s: "#36454e" },
  snow: { W: "#ebe5d8", w: "#b6c0c5" },
  sign: { p: "#7a5634", P: "#5a3f26", y: LANTERN },
  lodj: { r: "#3a2a1c", R: "#52392a", w: "#5c4128", y: LANTERN, c: "#2a1d12" },
  bus: { w: "#dcdcd2", y: LANTERN, l: "#fff6c0", g: "#1f6b45", k: "#0b0b0b" },
  lonePine: { G: "#ffe07a", g: "#c99630", t: "#7a5a1c" }
};
var MOOSE_PAL = {
  b: "#7a5634",
  d: "#4a321d",
  a: "#e6dab8",
  h: "#2e6b4a",
  p: "#d9a93e",
  e: "#0e2419",
  n: "#c08b5c",
  l: LANTERN,
  f: "#c8553d"
};
var MOOSE_TOPLIGHT = { b: "#a8794a", h: "#4f9a6c", a: "#fff4d8", n: "#e0ad7c" };
var OUTLINE = "#0a0705";

// web/src/scene/sprites.ts
var MOOSE_TOP = [
  "..a.a...a.a.....",
  "..aaa...aaa.....",
  "...aa.p.aa......",
  ".....hhhh.......",
  "....hhhhhh......",
  "....bbbbbbb.....",
  "....bbbebbbnn...",
  ".....bbbbbnnnl..",
  ".ff..fbbbb...l..",
  "bbbbbbfbbb......",
  "bbbbbbbbbb......",
  "bbbbbbbbbd......"
];
var MOOSE = {
  stand: [...MOOSE_TOP, ".d..d...d..d....", ".d..d...d..d....", ".d..d...d..d...."],
  step: [...MOOSE_TOP, "..d..d...d.d....", ".d...d..d...d...", ".d....d.d...d..."],
  sit: ["................", ...MOOSE_TOP.slice(0, 11), "dbbbbbbbbbd.....", "dd.......dd.....", "................"]
};
var SPR = {
  pine: ["..G..", ".GGg.", ".GGg.", "GGGgg", ".GGg.", "GGggg", "..t.."],
  spire: ["..G..", "..Gg.", ".GGg.", ".GGg.", ".GGgg", "GGGgg", ".GGg.", "GGGgg", "..t.."],
  round: [".GGg.", "GGGgg", "GGggg", ".Ggg.", "..t.."],
  krumm: ["..Gg.", ".GGgg", "GGgg."],
  krumm2: [".Gg..", "GGgg.", ".GGgg"],
  // Flag trees: the prevailing wind strips the west side, so branches stream east.
  flag: ["..G....", "..Gg...", "..G....", "..GGgg.", "..Gg...", "..GGggg", "..Gg...", "..t...."],
  flagSmall: [".G...", ".GGg.", ".G...", ".GGgg", ".t..."],
  rock: [".LLm.", "LLmms", "Lmmss"],
  boulder: ["..LLm..", ".LLmmm.", "LLmmmss"],
  shelf: ["LLLLLLLLm..", "mmmmmmmmsss"],
  cairn: ["..L..", ".Lm..", ".LLm.", "LLmms"],
  lodj: ["......c.....", "....RRcrr...", "..RRRRrrrr..", ".RRRRRrrrrr.", "RRRRRRrrrrrr", ".wwwwwwwwww.", ".wyywwyywyw.", ".wyywwyywww.", ".wwwwwwwwww."],
  bus: [".wwwwwwwwwwwwww.", "wyywyywyywyywyww", "wwwwwwwwwwwwwwwl", "gggggggggggggggg", "wwwwwwwwwwwwwwww", "..kk.......kk..."]
};
var DIGITS = {
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "8": ["###", "#.#", "###", "#.#", "###"]
};
function drawSprite(ctx, s, x, y, pal, flip = false) {
  const w = s[0].length;
  for (let r2 = 0; r2 < s.length; r2++) {
    const row = s[r2];
    for (let c = 0; c < w; c++) {
      const ch = row[c];
      if (ch === ".") continue;
      const col = pal[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x + (flip ? w - 1 - c : c), y + r2, 1, 1);
    }
  }
}
function drawHero(ctx, s, x, y, pal, flip = false, toplight = MOOSE_TOPLIGHT) {
  const w = s[0].length;
  const on = (r2, c) => r2 >= 0 && r2 < s.length && c >= 0 && c < w && s[r2][c] !== ".";
  ctx.fillStyle = OUTLINE;
  for (let r2 = -1; r2 <= s.length; r2++) {
    for (let c = -1; c <= w; c++) {
      if (on(r2, c)) continue;
      if (on(r2 - 1, c) || on(r2 + 1, c) || on(r2, c - 1) || on(r2, c + 1)) ctx.fillRect(x + (flip ? w - 1 - c : c), y + r2, 1, 1);
    }
  }
  for (let r2 = 0; r2 < s.length; r2++) {
    for (let c = 0; c < w; c++) {
      const ch = s[r2][c];
      if (ch === ".") continue;
      const col = !on(r2 - 1, c) && toplight[ch] || pal[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x + (flip ? w - 1 - c : c), y + r2, 1, 1);
    }
  }
}

// web/src/landmarks.ts
var RANK_LABELS = {
  sunriker: "Sunrikers catch their breath",
  treeline: "Above treeline",
  ridge: "Out on the ridge",
  summit_push: "The summit push"
};
var FLAVOR = [
  [0.1, "Trippees stop for gorp"],
  [0.28, "Prospies turn back"],
  [0.43, "Tour guides stop walking backwards"],
  [0.57, "Only UGAs know this trail"],
  [0.82, "Croo-only from here"]
];
var ft = (fraction) => Math.round(fraction * GAME_CONFIG.summitFt);
var LANDMARKS = [
  { ft: 0, label: "Trailhead at the Lodj", kind: "start" },
  ...CLIMB_RANKS.filter((r2) => r2.minFraction > 0 && r2.minFraction < 1).map((r2) => ({
    ft: ft(r2.minFraction),
    label: RANK_LABELS[r2.id] ?? r2.label,
    kind: "rank"
  })),
  ...FLAVOR.map(([f, label]) => ({ ft: ft(f), label, kind: "flavor" })),
  { ft: GAME_CONFIG.summitFt, label: "Moosilauke summit, 4,802 ft", kind: "summit" }
].sort((a, b) => a.ft - b.ft);
var rankAt = (id) => CLIMB_RANKS.find((r2) => r2.id === id)?.minFraction ?? 0;
var ZONES = [
  { id: "lodj", name: "Lodj woods", fraction: 0, line: "Trailhead at the Lodj" },
  { id: "spruce", name: "Spruce-fir", fraction: rankAt("sunriker"), line: RANK_LABELS.sunriker },
  { id: "krummholz", name: "Krummholz", fraction: rankAt("treeline"), line: RANK_LABELS.treeline },
  { id: "ridge", name: "The ridge", fraction: rankAt("ridge"), line: RANK_LABELS.ridge },
  { id: "summit", name: "Summit cone", fraction: 0.82, line: "Croo-only from here" }
];
function passed(from, to) {
  return LANDMARKS.filter((l) => l.ft > from && l.ft <= to);
}
function nextAbove(at) {
  return LANDMARKS.find((l) => l.ft > at) ?? null;
}
function highestReached(at) {
  return [...LANDMARKS].reverse().find((l) => l.ft <= at) ?? LANDMARKS[0];
}

// web/src/scene/world.ts
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) % 1e4 / 1e4;
  };
}
var hex = (h2) => {
  const n = parseInt(h2.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
};
var mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
var ZONE_STARTS = ZONES.map((z) => z.fraction);
function zoneIndex(e) {
  let z = 0;
  for (let i = 0; i < ZONE_STARTS.length; i++) if (e >= ZONE_STARTS[i]) z = i;
  return z;
}
var contour = (x) => 0.011 * Math.sin(x * 0.07) + 6e-3 * Math.sin(x * 0.19 + 1.3);
function crags(WH, peakY, seed, amp) {
  const r2 = rng(seed);
  const out = new Float32Array(WH);
  let y = peakY;
  let v = 0;
  while (y < WH) {
    const step = 3 + Math.floor(r2() * 6);
    const next = (r2() - 0.35) * amp;
    for (let k = 0; k < step && y + k < WH; k++) out[y + k] = v + (next - v) * k / step;
    v = next;
    y += step;
  }
  for (let yy = peakY; yy < WH; yy++) {
    const u = (yy - peakY) / (WH - peakY);
    out[yy] *= Math.max(0, 1 - u / 0.55);
  }
  return out;
}
function makeGeometry(W2, H2, opts) {
  const narrow = opts.narrow;
  const WH = opts.still ? H2 : Math.round(H2 * 3.35);
  const peakY = Math.round(opts.still ? H2 * 0.5 : H2 * 0.34);
  const trailTop = peakY + 3;
  const trailBase = opts.still ? Math.round(H2 * 0.92) : WH - Math.round(H2 * 0.34);
  const roadY = opts.still ? H2 - 4 : WH - Math.round(H2 * 0.12);
  const spread = narrow ? 0.8 : 0.62;
  const cxAt = (y) => W2 * 0.5 + Math.sin(y * 0.011) * W2 * 0.02;
  const westJag = crags(WH, peakY, 1769, 4);
  const eastJag = crags(WH, peakY, 4802, 9);
  const half = (y, west) => {
    if (y < peakY) return -1;
    const u = (y - peakY) / (WH - peakY);
    let hw = 3 + Math.pow(u, 0.62) * W2 * spread * (1 + 0.05 * Math.sin(u * 22));
    if (west) hw += W2 * 0.045 * Math.exp(-Math.pow((u - 0.24) / 0.06, 2)) + westJag[y];
    else hw += eastJag[y] - W2 * 0.03 * Math.exp(-Math.pow((u - 0.12) / 0.025, 2));
    return Math.max(0, hw);
  };
  const hwW = new Float32Array(WH);
  const hwE = new Float32Array(WH);
  for (let y = 0; y < WH; y++) {
    hwW[y] = half(y, true);
    hwE[y] = half(y, false);
  }
  const hill = (x) => WH * (opts.still ? 0.86 : 0.62) + Math.sin(x * 0.05) * 6 + Math.sin(x * 0.013) * 10;
  const inMtn = (x, y) => {
    if (y < 0 || y >= WH) return false;
    const cx = cxAt(y);
    return x < cx ? cx - x <= hwW[y] : x - cx <= hwE[y];
  };
  const inside = (x, y) => y > hill(x) || inMtn(x, y);
  const elevAt = (y) => (trailBase - y) / (trailBase - trailTop);
  const yAtElev = (e) => trailBase - e * (trailBase - trailTop);
  const r2 = rng(1895);
  const N = 11;
  const ampMax = narrow ? W2 * 0.28 : Math.min(W2 * 0.12, H2 * 0.6);
  const pts = [];
  for (let k = 0; k <= N; k++) {
    const jitter = k === 0 || k === N ? 0 : (r2() - 0.5) * 0.55;
    const y = Math.round(trailBase - (k + jitter) / N * (trailBase - trailTop));
    const e = elevAt(y);
    const side = k % 2 === 0 ? 1 : -1;
    const hwHere = Math.min(hwW[y] ?? 0, hwE[y] ?? 0);
    const tight = e > 0.5 ? 0.55 : 1;
    const amp = k === N ? 0 : Math.min(hwHere * 0.55, ampMax * tight * (0.65 + r2() * 0.35));
    pts.push([Math.round(cxAt(y) + side * amp), y]);
  }
  const trailXAt = (y) => {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      if (y <= y0 && y >= y1) return x0 + (x1 - x0) * (y0 - y) / Math.max(1, y0 - y1);
    }
    return cxAt(y);
  };
  const trailAt = (t) => {
    const y = yAtElev(Math.min(1, Math.max(0, t)));
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      if (y <= y0 && y >= y1) {
        const k = (y0 - y) / Math.max(1, y0 - y1);
        return { x: x0 + (x1 - x0) * k, y, dir: x1 >= x0 ? 1 : -1 };
      }
    }
    const last = pts[pts.length - 1];
    return { x: last[0], y: last[1], dir: 1 };
  };
  const halfAt = (y, west) => y < 0 || y >= WH ? -1 : (west ? hwW : hwE)[y];
  return { W: W2, H: H2, WH, peakY, trailTop, trailBase, roadY, narrow, pts, cxAt, halfAt, inMtn, inside, elevAt, yAtElev, trailAt, trailXAt };
}
function tor(ctx, x, y, w, h2, pal, r2) {
  const apex = Math.floor(w * (0.3 + r2() * 0.4));
  const second = r2() < 0.5 ? Math.floor(w * (0.7 + r2() * 0.25)) : -1;
  for (let c = 0; c < w; c++) {
    const main = 1 - Math.abs(c - apex) / (w * 0.62);
    const sub = second >= 0 ? 0.7 - Math.abs(c - second) / (w * 0.35) : 0;
    const colH = Math.max(1, Math.round(h2 * Math.max(main, sub, 0.12) + (r2() - 0.5) * 2.4));
    const top = y - colH;
    const lit = c <= apex;
    ctx.fillStyle = lit ? pal.m : pal.s;
    ctx.fillRect(x + c, top, 1, colH);
    ctx.fillStyle = lit ? pal.L : pal.m;
    ctx.fillRect(x + c, top, 1, 1);
    if (lit && colH > 4 && r2() < 0.25) {
      ctx.fillStyle = pal.s;
      ctx.fillRect(x + c, top + 2 + Math.floor(r2() * (colH - 3)), 1, 1);
    }
  }
  ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
  ctx.fillRect(x + w, y - 1, Math.max(2, Math.round(w / 3)), 1);
}
function snowPatch(ctx, cx, cy, rx, ry, r2, ok) {
  const wob = Array.from({ length: 8 }, () => 0.7 + r2() * 0.5);
  for (let y = -ry; y <= ry; y++) {
    for (let x = -rx; x <= rx; x++) {
      const a = Math.atan2(y / ry, x / rx);
      const k = wob[Math.floor((a + Math.PI) / (2 * Math.PI) * 8) % 8];
      if ((x / rx) ** 2 + (y / ry) ** 2 > k) continue;
      if (!ok(cx + x, cy + y)) continue;
      ctx.fillStyle = x < -rx * 0.2 ? PAL.snow.W : PAL.snow.w;
      ctx.fillRect(cx + x, cy + y, 1, 1);
    }
  }
}
function buildWorld(geom) {
  const { W: W2, H: H2, WH, peakY, roadY, cxAt, inMtn, inside, elevAt, yAtElev, trailXAt, pts } = geom;
  const c = document.createElement("canvas");
  c.width = W2;
  c.height = WH;
  const g = c.getContext("2d");
  const img = g.createImageData(W2, WH);
  const px = img.data;
  const zt = ZONE_TONES.map((z) => [hex(z.s), hex(z.m), hex(z.l)]);
  const rimW = hex(RIM_WEST);
  const rimE = hex(RIM_EAST);
  for (let y = 0; y < WH; y++) {
    const cx = cxAt(y);
    const u = Math.max(0, Math.min(1, (y - peakY) / (WH - peakY)));
    for (let x = 0; x < W2; x++) {
      if (!inside(x, y)) continue;
      const e = elevAt(y) + contour(x);
      const z = zoneIndex(e);
      const mtn = inMtn(x, y);
      const d = mtn ? (x - cx) / Math.max(1, geom.halfAt(y, x < cx)) : (x - cx) / (W2 * 0.6) * 0.4;
      const t = d - 0.22 * (1 - u) + 0.16 * Math.sin(y * 0.034 + x * 4e-3) + 0.09 * Math.sin(y * 0.012 + 2);
      let tone = t < -0.36 ? 2 : t < 0.24 ? 1 : 0;
      if (z >= 3) {
        const k = (y + Math.round(3 * Math.sin(x * 0.05 + y * 0.01))) % 11;
        const ledge = Math.sin(x * 0.09 + y * 0.7) + Math.sin(x * 0.035 - y * 0.3) > 1.25;
        if (ledge && k === 0) tone = Math.min(2, tone + 1);
        else if (ledge && k === 1) tone = Math.max(0, tone - 1);
      }
      let cc = zt[z][tone];
      const edge = !inside(x, y - 1) || !inside(x - 1, y) && x < cx || !inside(x + 1, y) && x > cx;
      if (edge && mtn) cc = x < cx ? rimW : rimE;
      const o = (y * W2 + x) * 4;
      px[o] = cc[0];
      px[o + 1] = cc[1];
      px[o + 2] = cc[2];
      px[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const terrain = document.createElement("canvas");
  terrain.width = W2;
  terrain.height = WH;
  terrain.getContext("2d").putImageData(img, 0, 0);
  const r2 = rng(4802);
  const props = [];
  const nearTrail = (x, y, pad2 = 5) => Math.abs(x - trailXAt(y)) < pad2;
  const n = Math.round(W2 * WH / 11);
  for (let i = 0; i < n; i++) {
    const x = Math.floor(r2() * W2);
    const y = Math.floor(r2() * WH);
    if (y > roadY - 8) continue;
    if (!inside(x, y) || !inside(x - 3, y - 8) || !inside(x + 3, y - 8)) continue;
    const e = elevAt(y) + contour(x);
    if (nearTrail(x, y) && e > -0.03 && e < 1.02) continue;
    const z = zoneIndex(e);
    const q = r2();
    const put = (s, pal) => props.push([y, () => drawSprite(g, s, x - Math.floor(s[0].length / 2), y - s.length + 1, pal)]);
    if (z === 0) {
      if (q < 0.3) put(SPR.pine, PAL.pineDark);
      else if (q < 0.74) put(SPR.pine, PAL.pine);
      else if (q < 0.9) put(SPR.round, PAL.pine);
    } else if (z === 1) {
      if (q < 6e-3) props.push([y, () => {
        g.fillStyle = PAL.birch.w;
        g.fillRect(x, y - 6, 1, 6);
        g.fillStyle = PAL.birch.k;
        g.fillRect(x, y - 3, 1, 1);
        drawSprite(g, [".Gg", "GGg"], x - 1, y - 8, PAL.birch);
      }]);
      else if (q < 0.93) put(q < 0.58 ? SPR.spire : SPR.pine, q < 0.33 ? PAL.pineDark : PAL.spire);
    } else if (z === 2) {
      if (q < 0.09) put(q < 0.045 ? SPR.krumm : SPR.krumm2, PAL.krumm);
      else if (q < 0.15) put(q < 0.12 ? SPR.flag : SPR.flagSmall, PAL.flagTree);
      else if (q < 0.18) put(SPR.boulder, PAL.rock);
      else if (q < 0.186) {
        const w = 7 + Math.floor(r2() * 5);
        const h2 = 6 + Math.floor(r2() * 5);
        props.push([y, () => tor(g, x - (w >> 1), y, w, h2, PAL.rock, rng(x * 31 + y))]);
      }
    } else if (z === 3) {
      if (q < 0.022) put(SPR.shelf, PAL.granite);
      else if (q < 0.04) put(SPR.boulder, PAL.granite);
      else if (q < 0.05) put(SPR.flagSmall, PAL.flagTree);
      else if (q < 0.056) {
        const w = 9 + Math.floor(r2() * 9);
        const h2 = 7 + Math.floor(r2() * 7);
        props.push([y, () => tor(g, x - (w >> 1), y, w, h2, PAL.granite, rng(x * 17 + y))]);
      } else if (q < 0.061 && e > 0.6) {
        const rx = 6 + Math.floor(r2() * 9);
        const ry = 2 + Math.floor(r2() * 2);
        props.push([y, () => snowPatch(g, x, y, rx, ry, rng(x + y * 7), inMtn)]);
      }
    } else if (q < 0.03) {
      put(SPR.boulder, PAL.granite);
    } else if (q < 0.036) {
      const w = 6 + Math.floor(r2() * 5);
      props.push([y, () => tor(g, x - (w >> 1), y, w, 5 + Math.floor(r2() * 3), PAL.granite, rng(x * 7 + y))]);
    }
  }
  props.sort((a, b) => a[0] - b[0]);
  for (const [, draw] of props) draw();
  const path = [];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s < steps; s++) path.push([Math.round(x0 + (x1 - x0) * s / steps), Math.round(y0 + (y1 - y0) * s / steps)]);
  }
  const [sx0, sy0] = pts[0];
  for (let y = roadY - 1; y > sy0; y--) path.unshift([sx0, y]);
  g.fillStyle = TRAIL_CASE;
  for (const [x, y] of path) {
    g.fillRect(x - 1, y, 3, 1);
    g.fillRect(x, y - 1, 1, 3);
  }
  g.fillStyle = TRAIL;
  path.forEach(([x, y], i) => {
    if (i % 3 !== 2) g.fillRect(x, y, 1, 1);
  });
  const treeline = yAtElev(ZONE_STARTS[2]);
  for (let i = 0; i < path.length; i += 22) {
    const [x, y] = path[i];
    if (y > treeline || y < peakY + 6) continue;
    const side = i % 44 === 0 ? 3 : -7;
    drawSprite(g, SPR.cairn, x + side, y - 3, PAL.granite);
  }
  for (const start of ZONE_STARTS.slice(1)) {
    const y = Math.round(yAtElev(start));
    const tx = trailXAt(y);
    const x = Math.round(tx + (tx < cxAt(y) ? 3 : -8));
    drawSprite(g, ["ppppp", "ppppp", "..p..", "..p..", "..p.."], x, y - 5, PAL.sign);
    g.fillStyle = PAL.sign.y;
    g.fillRect(x + 1, y - 5, 3, 1);
  }
  g.fillStyle = "#0b0f0d";
  g.fillRect(0, roadY, W2, 5);
  g.fillStyle = "#262b28";
  g.fillRect(0, roadY, W2, 1);
  g.fillStyle = "#c9b46a";
  for (let x = 0; x < W2; x += 6) g.fillRect(x, roadY + 2, 3, 1);
  g.fillStyle = "#06120b";
  g.fillRect(0, roadY + 5, W2, WH - roadY - 5);
  for (let x = -2; x < W2; x += 5) drawSprite(g, SPR.pine, x, WH - 7 - x * 7 % 3, { G: "#081710", g: "#050f0a", t: "#030906" });
  const lodjX = sx0 + 8;
  const lodjY = roadY - 9;
  drawSprite(g, SPR.lodj, lodjX, lodjY, PAL.lodj);
  const lanterns = [[sx0 - 3, roadY - 1], [sx0 + 3, roadY - 1]];
  for (const [lx, ly] of lanterns) {
    g.fillStyle = "#2a1d12";
    g.fillRect(lx, ly - 4, 1, 4);
    g.fillStyle = PAL.sign.y;
    g.fillRect(lx, ly - 5, 1, 1);
  }
  const scx = Math.round(cxAt(peakY));
  const scy = peakY + 2;
  drawSprite(g, ["...L...", "..LLm..", ".LLmm..", ".LLmms.", "LLLmmss"], scx - 9, scy - 4, PAL.granite);
  const signX = scx + 1;
  const signY = scy - 12;
  g.fillStyle = PAL.sign.P;
  g.fillRect(signX + 2, signY + 7, 1, 6);
  g.fillRect(signX + 14, signY + 7, 1, 6);
  g.fillStyle = PAL.sign.p;
  g.fillRect(signX, signY, 17, 7);
  g.fillStyle = PAL.sign.P;
  g.fillRect(signX, signY + 6, 17, 1);
  [..."4802"].forEach((ch, i) => drawSprite(g, DIGITS[ch], signX + 1 + i * 4, signY + 1, { "#": PAL.sign.y }));
  const crest = [];
  for (let y = peakY; y < yAtElev(ZONE_STARTS[3]); y += 3) {
    for (let x = 0; x < W2; x++) {
      if (inMtn(x, y)) {
        crest.push([x, y]);
        break;
      }
    }
  }
  const r22 = rng(1895);
  const stars = Array.from({ length: Math.round(W2 * H2 / 80) }, () => ({ x: Math.floor(r22() * W2), y: Math.floor(r22() * H2 * 0.8), tw: r22() < 0.3 ? r22() * 6 : -1, big: r22() < 0.04 }));
  const wisps = Array.from({ length: 4 }, (_, i) => ({ e: 0.52 + i * 0.07, x: r22() * W2, w: 18 + r22() * 20, v: 4e-3 + r22() * 4e-3 }));
  return { geom, world: c, terrain, night: sky(W2, H2, SKY_NIGHT, true), dawn: sky(W2, H2, SKY_DAWN, false), ridges: ridges(W2, H2), stars, wisps, smoke: [lodjX + 6, lodjY], flag: [signX + 16, signY - 6], lanterns, crest };
}
function sky(W2, H2, stops, night) {
  const c = document.createElement("canvas");
  c.width = W2;
  c.height = H2;
  const g = c.getContext("2d");
  const cols = stops.map(([h2, at]) => [hex(h2), at]);
  const STEPS = 7;
  for (let y = 0; y < H2; y++) {
    const f = y / H2;
    let i = 0;
    while (i < cols.length - 2 && f > cols[i + 1][1]) i++;
    const a = cols[i];
    const b = cols[i + 1];
    const m = Math.max(0, Math.min(1, (f - a[1]) / (b[1] - a[1])));
    const cc = mix(a[0], b[0], Math.floor(m * STEPS) / STEPS);
    g.fillStyle = `rgb(${cc.join(",")})`;
    g.fillRect(0, y, W2, 1);
  }
  if (night) {
    const mx = Math.round(W2 * 0.18);
    const my = Math.round(H2 * 0.2);
    for (const [rr, a] of [[12, 0.05], [9, 0.08], [7, 0.12]]) {
      g.fillStyle = `rgba(230, 218, 184, ${a})`;
      for (let y = -rr; y <= rr; y++) for (let x = -rr; x <= rr; x++) if (x * x + y * y <= rr * rr) g.fillRect(mx + x, my + y, 1, 1);
    }
    g.fillStyle = "#efe5c6";
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26) g.fillRect(mx + x, my + y, 1, 1);
    g.fillStyle = "#d6c79f";
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26 && x + y > 3) g.fillRect(mx + x, my + y, 1, 1);
    g.fillStyle = "#c4b48a";
    g.fillRect(mx - 2, my - 1, 2, 2);
    g.fillRect(mx + 2, my + 2, 1, 1);
  }
  return c;
}
function ridges(W2, H2) {
  const h2 = Math.round(H2 * 0.55);
  const c = document.createElement("canvas");
  c.width = W2 + 16;
  c.height = h2;
  const g = c.getContext("2d");
  const r2 = rng(1769);
  const ridge = (base, amp, col, freq, snow) => {
    const ph = r2() * 6;
    for (let x = 0; x < W2 + 16; x++) {
      const y = Math.round(base + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.7 + ph) * amp * 0.4);
      g.fillStyle = col.fill;
      g.fillRect(x, y, 1, h2 - y);
      g.fillStyle = col.rim;
      g.fillRect(x, y, 1, 1);
      if (snow && y < base - amp * 0.6) {
        g.fillStyle = "#8e9a98";
        g.fillRect(x, y + 1, 1, 2);
      }
    }
  };
  ridge(h2 * 0.18, 9, FAR_RIDGES[0], 0.03, true);
  ridge(h2 * 0.32, 7, FAR_RIDGES[1], 0.045, true);
  ridge(h2 * 0.46, 6, FAR_RIDGES[2], 0.07, false);
  for (let x = 0; x < W2 + 16; x++) {
    const top = Math.round(h2 * 0.6 + Math.sin(x * 0.16) * 1.5 + Math.sin(x * 0.05) * 2);
    g.fillStyle = CLOUD[0];
    g.fillRect(x, top, 1, h2 - top);
    const top2 = Math.round(h2 * 0.72 + Math.sin(x * 0.2 + 1) * 1.5);
    g.fillStyle = CLOUD[1];
    g.fillRect(x, top2, 1, h2 - top2);
  }
  return c;
}

// web/src/scene/scene.ts
var SUMMIT_FT = GAME_CONFIG.summitFt;
var CLIMB_MS = 1700;
var CAMERA_PAN_MS = 1500;
var easeInOut = (f) => f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
var clamp01 = (n) => Math.min(1, Math.max(0, n));
var Scene = class {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.reducedMotion = reducedMotion;
    __publicField(this, "ctx");
    __publicField(this, "w");
    __publicField(this, "g");
    __publicField(this, "fromT", 0);
    __publicField(this, "toT", 0);
    __publicField(this, "climbStart", -1e9);
    __publicField(this, "sitUntil", 0);
    __publicField(this, "flashUntil", 0);
    __publicField(this, "fireworksUntil", 0);
    __publicField(this, "nextBurst", 0);
    __publicField(this, "headShakeUntil", 0);
    __publicField(this, "blinkAt", 2e3);
    __publicField(this, "lastStep", false);
    __publicField(this, "mood", "idle");
    __publicField(this, "camMode", "title");
    __publicField(this, "camY", null);
    __publicField(this, "camPan", null);
    __publicField(this, "guides", null);
    __publicField(this, "ghostFt", null);
    __publicField(this, "pines", []);
    __publicField(this, "particles", []);
    __publicField(this, "flakes", []);
    __publicField(this, "hikers", []);
    __publicField(this, "bus", { x: -40, dir: 1, next: 2500 });
    __publicField(this, "geese", { x: -60, y: 20, next: 4e3 });
    __publicField(this, "jay", { t: -1, next: 9e3, from: 0, to: 0 });
    __publicField(this, "listeners", /* @__PURE__ */ new Set());
    __publicField(this, "raf", 0);
    __publicField(this, "last", performance.now());
    __publicField(this, "resizeTimer");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas unavailable");
    this.ctx = ctx;
    this.resize();
    window.addEventListener("resize", () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.resize(), 120);
    });
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }
  // ---------- Public API ----------
  setElevation(ft2, animate) {
    const t = clamp01(ft2 / SUMMIT_FT);
    const now = performance.now();
    this.fromT = animate && !this.reducedMotion() ? this.currentT(now) : t;
    this.toT = t;
    this.climbStart = now;
  }
  setMood(mood) {
    this.mood = mood;
  }
  /** 'title' frames the moonlit summit; 'follow' keeps the moose low in frame. Switching pans the camera. */
  setCamera(mode, pan = true) {
    if (mode === this.camMode) return;
    this.camMode = mode;
    if (pan && this.camY !== null && !this.reducedMotion()) this.camPan = { from: this.camY, start: performance.now() };
    else this.camY = null;
  }
  setGuides(guides) {
    this.guides = guides;
  }
  /** A friend's moose, parked where their challenge link says they finished. */
  setGhost(ft2) {
    this.ghostFt = ft2;
  }
  lonePine() {
    this.flashUntil = performance.now() + 700;
    this.pines.push(this.toT);
    const p = this.g.trailAt(this.toT);
    this.burst({ x: p.x, y: p.y - 8 }, ["#ffcf4a", "#fff2b0", "#ffffff"], 36, 1.1);
  }
  puff() {
    const p = this.g.trailAt(this.currentT(performance.now()));
    this.burst({ x: p.x, y: p.y - 4 }, ["#f4eedd", "#cfd6cc"], 10, 0.4);
    this.headShakeUntil = performance.now() + 420;
  }
  sit() {
    this.sitUntil = performance.now() + 2200;
    this.puff();
  }
  summit(rankId) {
    if (rankId === "summit_push" || rankId === "summit") {
      this.fireworksUntil = performance.now() + (rankId === "summit" ? 6e3 : 3500);
      this.nextBurst = 0;
    }
  }
  /** Called every frame with screen positions. Returns an unsubscribe function. */
  onFrame(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  destroy() {
    cancelAnimationFrame(this.raf);
  }
  // ---------- Internals ----------
  pixelSize() {
    const narrow = window.innerWidth < 900;
    return Math.max(3, Math.min(6, Math.round(window.innerHeight / (narrow ? 200 : 165))));
  }
  resize() {
    const p = this.pixelSize();
    const W2 = Math.ceil(window.innerWidth / p);
    const H2 = Math.ceil(window.innerHeight / p);
    this.canvas.width = W2;
    this.canvas.height = H2;
    this.g = makeGeometry(W2, H2, { narrow: window.innerWidth < 900 });
    this.w = buildWorld(this.g);
    this.camY = null;
    this.camPan = null;
    this.hikers = Array.from({ length: 5 }, (_, i) => ({ t: 0.08 + i * 0.19, v: 35e-7 + Math.random() * 2e-6 }));
    this.flakes = Array.from({ length: Math.round(W2 * H2 / 220) }, (_, i) => ({ x: i * 37 % W2, y: i * 53 % H2, v: 0.06 + i * 13 % 10 / 70, d: i % 7 / 7 }));
  }
  currentT(now) {
    const f = clamp01((now - this.climbStart) / CLIMB_MS);
    return this.fromT + (this.toT - this.fromT) * easeInOut(f);
  }
  titleY() {
    return -Math.round(this.g.H * (this.g.narrow ? 0.22 : 0.34));
  }
  followY(t) {
    const { H: H2, WH } = this.g;
    const p = this.g.trailAt(t);
    return Math.max(-H2 * 0.5, Math.min(WH - H2, p.y - H2 * (this.g.narrow ? 0.8 : 0.79)));
  }
  burst(at, colors, n, speed = 0.9) {
    if (this.reducedMotion()) return;
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + Math.random() * 0.4;
      const s = speed * (0.4 + Math.random());
      this.particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.3, life: 0, max: 40 + Math.random() * 30, color: colors[i % colors.length] });
    }
  }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(64, now - this.last);
    this.last = now;
    this.draw(now, dt);
  }
  draw(now, dt) {
    const { ctx, w, g } = this;
    const { W: W2, H: H2, WH } = g;
    const rm = this.reducedMotion();
    const t = this.currentT(now);
    const climbing = now - this.climbStart < CLIMB_MS && this.toT !== this.fromT;
    const p = g.trailAt(t);
    const target = this.camMode === "title" ? this.titleY() : this.followY(t);
    if (this.camPan) {
      const f = clamp01((now - this.camPan.start) / CAMERA_PAN_MS);
      this.camY = this.camPan.from + (target - this.camPan.from) * easeInOut(f);
      if (f >= 1) this.camPan = null;
    } else {
      if (this.camY === null) this.camY = target;
      this.camY += (target - this.camY) * (rm ? 1 : 0.08);
    }
    const camY = Math.round(this.camY);
    const camP = clamp01(1 - camY / (WH - H2));
    const dawn = clamp01((t - 0.12) / 0.85);
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(w.night, 0, 0);
    if (dawn > 0) {
      ctx.globalAlpha = dawn;
      ctx.drawImage(w.dawn, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (dawn < 0.9) {
      ctx.fillStyle = STAR;
      for (const s of w.stars) {
        if (!rm && s.tw >= 0 && Math.sin(now / 500 + s.tw) < -0.3) continue;
        ctx.globalAlpha = (1 - dawn) * (s.tw >= 0 ? 1 : 0.55);
        ctx.fillRect(s.x, s.y, 1, 1);
        if (s.big) {
          ctx.globalAlpha *= 0.6;
          ctx.fillRect(s.x - 1, s.y, 1, 1);
          ctx.fillRect(s.x + 1, s.y, 1, 1);
          ctx.fillRect(s.x, s.y - 1, 1, 1);
          ctx.fillRect(s.x, s.y + 1, 1, 1);
        }
      }
      ctx.globalAlpha = 1;
    }
    this.drawGeese(now, dt, rm);
    const ry = Math.round(H2 * 0.1 + camP * H2 * 0.5);
    if (dawn > 0.45) {
      ctx.fillStyle = SUN;
      const sx = Math.round(W2 * 0.28);
      const sy = ry + Math.round(H2 * 0.2) - Math.round((dawn - 0.45) * 30);
      for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) if (x * x + y * y <= 66) ctx.fillRect(sx + x, sy + y, 1, 1);
    }
    ctx.drawImage(w.ridges, -8, ry);
    ctx.setTransform(1, 0, 0, 1, 0, -camY);
    ctx.drawImage(w.world, 0, 0);
    this.drawAmbient(now, dt, rm, camY);
    this.drawGuides(now, camY);
    for (const pt of this.pines) {
      const q = g.trailAt(pt);
      drawHero(ctx, SPR.pine, Math.round(q.x) + 5, Math.round(q.y) - 7, PAL.lonePine, false, {});
    }
    if (this.ghostFt !== null && this.camMode === "follow") {
      const q = g.trailAt(this.ghostFt / SUMMIT_FT);
      ctx.globalAlpha = 0.42;
      drawSprite(ctx, MOOSE.stand, Math.round(q.x) - 8, Math.round(q.y) - 15, MOOSE_PAL, q.dir < 0);
      ctx.globalAlpha = 1;
    }
    const step = climbing && Math.floor(now / 130) % 2 === 0;
    if (step !== this.lastStep) {
      this.lastStep = step;
      if (step) this.particles.push({ x: p.x - p.dir * 5, y: p.y, vx: -p.dir * 0.15, vy: -0.12, life: 0, max: 22, color: "#c9c2a8" });
    }
    const frame = now < this.sitUntil ? MOOSE.sit : step ? MOOSE.step : MOOSE.stand;
    let mx = Math.round(p.x) - 8;
    const my = Math.round(p.y) - frame.length + (step ? -1 : 0);
    if (now < this.headShakeUntil && !rm) mx += Math.round(Math.sin(now / 30) * 1.2);
    if (now > this.blinkAt + 140) this.blinkAt = now + 2400 + Math.random() * 2600;
    const pal = now > this.blinkAt ? { ...MOOSE_PAL, e: MOOSE_PAL.b } : MOOSE_PAL;
    const sway = rm ? 0 : Math.round(Math.sin(now / 400));
    const lx = p.dir < 0 ? mx + 2 : mx + 13;
    const glow = 0.14 + (rm ? 0 : Math.sin(now / 180) * 0.03);
    for (let r2 = 12; r2 >= 3; r2 -= 3) {
      ctx.fillStyle = `rgba(242, 193, 78, ${glow * (1.4 - r2 / 12)})`;
      ctx.fillRect(lx - r2 + sway, my + 8 - r2, r2 * 2 + 1, r2 * 2 + 1);
    }
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fillRect(mx + 1, Math.round(p.y) + 1, 12, 1);
    ctx.fillRect(mx + 3, Math.round(p.y) + 2, 8, 1);
    drawHero(ctx, frame, mx, my, pal, p.dir < 0);
    this.drawJay(now, dt, rm, p);
    this.particles = this.particles.filter((q) => q.life < q.max);
    for (const q of this.particles) {
      q.life += 1;
      q.x += q.vx;
      q.y += q.vy;
      q.vy += 0.02;
      ctx.globalAlpha = 1 - q.life / q.max;
      ctx.fillStyle = q.color;
      ctx.fillRect(Math.round(q.x), Math.round(q.y), 1, 1);
    }
    ctx.globalAlpha = 1;
    if (now < this.fireworksUntil && now > this.nextBurst && !rm) {
      this.nextBurst = now + 380 + Math.random() * 300;
      const colors = [["#d9a93e", "#f2c14e"], ["#6fa77f", "#f4eedd"], ["#7b6bb0", "#e6dab8"], ["#c8553d", "#f2c14e"]][Math.floor(Math.random() * 4)];
      this.burst({ x: W2 * 0.5 + (Math.random() - 0.5) * W2 * 0.6, y: camY + H2 * (0.12 + Math.random() * 0.3) }, colors, 22, 0.8);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!rm) {
      const wind = 0.05 + camP * 0.35;
      ctx.fillStyle = "rgba(244, 238, 221, 0.7)";
      const visible = Math.round(this.flakes.length * (0.3 + camP * 0.7));
      for (let i = 0; i < visible; i++) {
        const f = this.flakes[i];
        f.y += f.v;
        f.x += wind + Math.sin(now / 1200 + f.d * 6) * 0.06;
        if (f.y > H2) {
          f.y = -1;
          f.x = Math.random() * W2;
        }
        if (f.x > W2) f.x = 0;
        ctx.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
    }
    if (this.mood === "focus") {
      const shade = ctx.createLinearGradient(0, 0, 0, H2 * 0.6);
      shade.addColorStop(0, "rgba(3, 9, 6, 0.42)");
      shade.addColorStop(1, "rgba(3, 9, 6, 0)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W2, H2 * 0.6);
    }
    if (now < this.flashUntil) {
      ctx.fillStyle = `rgba(217, 169, 62, ${0.35 * ((this.flashUntil - now) / 700)})`;
      ctx.fillRect(0, 0, W2, H2);
    }
    this.publish(t, mx, my, p, camY);
  }
  drawGeese(now, dt, rm) {
    const gz = this.geese;
    if (rm || now < gz.next) return;
    const { ctx } = this;
    gz.x += dt * 0.012;
    if (gz.x > this.g.W + 40) {
      gz.x = -50;
      gz.y = 8 + Math.random() * this.g.H * 0.22;
      gz.next = now + 16e3 + Math.random() * 12e3;
    }
    ctx.fillStyle = "#0a120e";
    const flap = Math.floor(now / 220) % 2;
    for (let i = 0; i < 7; i++) {
      const k = i === 0 ? 0 : Math.ceil(i / 2);
      const sgn = i % 2 ? 1 : -1;
      const bx = Math.round(gz.x - k * 4);
      const by = Math.round(gz.y + (i ? sgn * k * 2 : 0));
      ctx.fillRect(bx, by, 1, 1);
      ctx.fillRect(bx - 1, by + (flap ? -1 : 1), 1, 1);
      ctx.fillRect(bx + 1, by + (flap ? -1 : 1), 1, 1);
    }
  }
  /** Mist, smoke, wind off the crest, lanterns, the bus, hikers, ravens and the summit flag. */
  drawAmbient(now, dt, rm, camY) {
    const { ctx, w, g } = this;
    if (!rm) {
      for (const wp of w.wisps) {
        wp.x += wp.v * dt;
        if (wp.x > g.W + wp.w) wp.x = -wp.w;
        const y = Math.round(g.yAtElev(wp.e));
        const x = Math.round(wp.x);
        ctx.fillStyle = "rgba(214, 222, 224, 0.22)";
        ctx.fillRect(x, y, Math.round(wp.w), 2);
        ctx.fillRect(x + 3, y - 1, Math.round(wp.w) - 8, 1);
        ctx.fillStyle = "rgba(214, 222, 224, 0.12)";
        ctx.fillRect(x - 4, y + 2, Math.round(wp.w) + 6, 1);
      }
      const [sx, sy] = w.smoke;
      for (let i = 0; i < 8; i++) {
        const age = (now / 1e3 + i / 8) % 1;
        ctx.fillStyle = `rgba(207, 214, 204, ${0.45 * (1 - age)})`;
        ctx.fillRect(Math.round(sx + Math.sin(age * 5 + i) * 1.5 + age * 6), Math.round(sy - 1 - age * 18), age > 0.5 ? 2 : 1, 1);
      }
      for (let i = 0; i < w.crest.length; i += 2) {
        const [cx, cy] = w.crest[i];
        if (cy - camY < -4 || cy - camY > g.H + 4) continue;
        const age = (now / 1400 + i * 0.37) % 1;
        ctx.fillStyle = `rgba(244, 240, 228, ${0.5 * (1 - age)})`;
        ctx.fillRect(Math.round(cx - age * 10), Math.round(cy - 1 - age * 3), age < 0.4 ? 2 : 1, 1);
      }
    }
    for (const [lx, ly] of w.lanterns) {
      const a = 0.16 + (rm ? 0 : Math.sin(now / 260 + lx) * 0.04);
      ctx.fillStyle = `rgba(242, 193, 78, ${a})`;
      ctx.fillRect(lx - 2, ly - 7, 5, 5);
      ctx.fillStyle = `rgba(242, 193, 78, ${a * 0.5})`;
      ctx.fillRect(lx - 4, ly - 9, 9, 9);
    }
    const b = this.bus;
    if (!rm && now > b.next) {
      b.x += dt * 0.025 * b.dir;
      const bx = Math.round(b.x);
      const by = g.roadY - 5;
      ctx.fillStyle = "rgba(255, 246, 192, 0.16)";
      ctx.fillRect(b.dir > 0 ? bx + 16 : bx - 14, by + 1, 14, 4);
      drawSprite(ctx, SPR.bus, bx, by, PAL.bus, b.dir < 0);
      if (b.dir > 0 && b.x > g.W + 30 || b.dir < 0 && b.x < -40) {
        b.dir *= -1;
        b.next = now + 9e3 + Math.random() * 9e3;
      }
    }
    const here = this.currentT(now);
    for (const hk of this.hikers) {
      if (!rm) hk.t += hk.v * dt;
      if (hk.t > 1) hk.t = 0.02;
      if (Math.abs(hk.t - here) < 0.015) continue;
      const q = g.trailAt(hk.t);
      const hx = Math.round(q.x);
      const hy = Math.round(q.y);
      ctx.fillStyle = "#120c08";
      ctx.fillRect(hx, hy - 3, 1, 3);
      ctx.fillStyle = "#fff2b0";
      ctx.fillRect(hx + (q.dir > 0 ? 1 : -1), hy - 3, 1, 1);
      ctx.fillStyle = "rgba(255, 242, 176, 0.18)";
      ctx.fillRect(hx + (q.dir > 0 ? 1 : -4), hy - 4, 4, 3);
    }
    const [fx, fy] = w.flag;
    if (!rm) {
      for (let i = 0; i < 2; i++) {
        const a = now / 1800 + i * Math.PI;
        const rx = Math.round(fx - 8 + Math.cos(a) * 16);
        const rY = Math.round(fy - 8 + Math.sin(a) * 5);
        const up = Math.floor(now / 180 + i) % 2;
        ctx.fillStyle = "#050505";
        ctx.fillRect(rx, rY, 1, 1);
        ctx.fillRect(rx - 1, rY + (up ? -1 : 0), 1, 1);
        ctx.fillRect(rx + 1, rY + (up ? -1 : 0), 1, 1);
      }
    }
    ctx.fillStyle = PAL.sign.P;
    ctx.fillRect(fx - 1, fy, 1, 6);
    for (let x = 0; x < 6; x++) {
      const wv = rm ? 0 : Math.round(Math.sin(now / 120 - x * 0.9));
      ctx.fillStyle = x < 1 ? "#d9a93e" : LANTERN;
      ctx.fillRect(fx + x, fy + wv, 1, 3);
    }
  }
  /** Tier thresholds: a faint dotted guide with short edge ticks; the one you landed on is brighter. */
  drawGuides(now, camY) {
    if (!this.guides) return;
    const { ctx, g } = this;
    const climbing = now - this.climbStart < CLIMB_MS;
    const shown = this.currentT(now);
    for (const gd of this.guides) {
      const e = clamp01(gd.ft / SUMMIT_FT);
      const y = Math.round(g.yAtElev(e));
      if (y - camY < -2 || y - camY > g.H + 2) continue;
      const lit = gd.hit && !climbing;
      ctx.fillStyle = gd.color;
      ctx.globalAlpha = lit ? 0.5 : shown >= e ? 0.24 : 0.14;
      for (let x = 0; x < g.W; x += 3) ctx.fillRect(x, y, 1, 1);
      ctx.globalAlpha = lit ? 1 : 0.7;
      const tick = lit ? 8 : 4;
      ctx.fillRect(0, y, tick, 1);
      ctx.fillRect(g.W - tick, y, tick, 1);
      ctx.globalAlpha = 1;
    }
  }
  /** A gray jay drops in beside the moose now and then, the way they do on White Mountain summits. */
  drawJay(now, dt, rm, p) {
    const j = this.jay;
    if (!rm && this.mood === "focus" && j.t < 0 && now > j.next) {
      j.t = 0;
      j.from = -10;
      j.to = p.x + (p.dir > 0 ? -12 : 12);
    }
    if (j.t < 0) return;
    j.t += dt / 2200;
    const f = Math.min(1, j.t);
    const jx = Math.round(j.from + (j.to - j.from) * Math.min(1, f * 1.6));
    const land = f >= 0.62 && f < 0.9;
    const jy = Math.round(p.y - (land ? 3 : 3 + (1 - Math.min(1, f * 1.6)) * 24 + Math.max(0, (f - 0.9) * 120)));
    const flap = !land && Math.floor(now / 90) % 2;
    const { ctx } = this;
    ctx.fillStyle = "#8a9096";
    ctx.fillRect(jx, jy, 3, 2);
    ctx.fillStyle = "#e8eaea";
    ctx.fillRect(jx + 2, jy, 1, 1);
    ctx.fillStyle = "#2a2e30";
    ctx.fillRect(jx + 3, jy, 1, 1);
    ctx.fillStyle = "#6a7076";
    ctx.fillRect(jx - 1, jy + (flap ? -1 : 1), 2, 1);
    if (j.t > 1.1) {
      j.t = -1;
      j.next = now + 12e3 + Math.random() * 1e4;
    }
  }
  publish(t, mx, my, p, camY) {
    const css = this.canvas.clientWidth / Math.max(1, this.canvas.width);
    const { g } = this;
    const root = document.documentElement.style;
    root.setProperty("--moose-x", `${Math.round((mx + 8) * css)}px`);
    root.setProperty("--moose-y", `${Math.round((my - camY) * css)}px`);
    if (!this.listeners.size) return;
    const view = {
      mooseX: p.x * css,
      mooseTop: (my - camY) * css,
      mooseFeet: (Math.round(p.y) - camY) * css,
      ft: Math.round(t * SUMMIT_FT),
      zone: zoneIndex(t),
      zoneYs: ZONE_STARTS.map((z) => (g.yAtElev(z) - camY) * css),
      yForFt: (ft2) => (g.yAtElev(clamp01(ft2 / SUMMIT_FT)) - camY) * css,
      phaseTitle: this.camMode === "title"
    };
    for (const fn of this.listeners) fn(view);
  }
};
function paintStill(ctx, w, h2, elevationFt2, lonePines) {
  const geom = makeGeometry(w, h2, { narrow: true, still: true });
  const world = buildWorld(geom);
  const t = clamp01(elevationFt2 / SUMMIT_FT);
  const dawn = clamp01((t - 0.12) / 0.85);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(world.night, 0, 0);
  if (dawn > 0) {
    ctx.globalAlpha = dawn;
    ctx.drawImage(world.dawn, 0, 0);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = STAR;
  ctx.globalAlpha = 1 - dawn;
  for (const s of world.stars) ctx.fillRect(s.x, s.y, 1, 1);
  ctx.globalAlpha = 1;
  ctx.drawImage(world.ridges, -8, Math.round(h2 * 0.52));
  ctx.drawImage(world.world, 0, 0);
  for (let i = 0; i < lonePines; i++) {
    const q = geom.trailAt(Math.max(0, t - 0.04 * (i + 1)));
    drawHero(ctx, SPR.pine, Math.round(q.x) + 5, Math.round(q.y) - 7, PAL.lonePine, false, {});
  }
  const p = geom.trailAt(t);
  drawHero(ctx, MOOSE.stand, Math.round(p.x) - 8, Math.round(p.y) - MOOSE.stand.length, MOOSE_PAL, p.dir < 0);
}

// web/src/share-image.ts
var W = 1080;
var H = 1350;
var PX = 6;
var TIER_HEX = {
  prospie: "#8fa39a",
  tour_guide: "#b9a27a",
  trippee: "#6fa77f",
  uga: "#3f8f86",
  croo: "#7b6bb0",
  lone_pine: "#d9a93e",
  timeout: "#4a5a50"
};
async function fontsReady() {
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load("120px Graduate"),
        document.fonts.load('600 48px "Pixelify Sans"')
      ]),
      new Promise((r2) => setTimeout(r2, 1200))
    ]);
  } catch {
  }
}
async function renderShareImage(record, url = location.host) {
  await fontsReady();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const small = document.createElement("canvas");
  small.width = Math.ceil(W / PX);
  small.height = Math.ceil(H / PX);
  const lonePines = record.results.filter((r2) => r2.outcome.kind === "accepted" && r2.outcome.tier === "lone_pine").length;
  paintStill(small.getContext("2d"), small.width, small.height, record.elevationFt, lonePines);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, small.width * PX, small.height * PX);
  const shade = ctx.createLinearGradient(0, 0, 0, 760);
  shade.addColorStop(0, "rgba(4, 13, 8, 0.6)");
  shade.addColorStop(0.75, "rgba(4, 13, 8, 0.45)");
  shade.addColorStop(1, "rgba(4, 13, 8, 0)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, 760);
  const display = "Graduate, Rockwell, Georgia, serif";
  const pixel = '"Pixelify Sans", ui-monospace, Menlo, monospace';
  const center = (text, y, font, color, shadow) => {
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    if (shadow) {
      ctx.fillStyle = shadow;
      ctx.fillText(text, W / 2, y + 10);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, y);
  };
  center("DARTILLION", 150, `64px ${display}`, "#f4eedd", "#2e6b4a");
  center(`Climb #${record.climbNumber}`, 220, `600 40px ${pixel}`, "#d9a93e");
  center(`${record.elevationFt.toLocaleString("en-US")} ft`, 380, `150px ${display}`, "#f4eedd", "#2e6b4a");
  const rank = CLIMB_RANKS.find((r2) => r2.id === record.rankId)?.label ?? "";
  center(rank, 460, `600 56px ${pixel}`, "#d9a93e");
  const barW = 120;
  const gap = 28;
  const total = record.results.length * barW + (record.results.length - 1) * gap;
  let x = (W - total) / 2;
  const baseY = 610;
  record.results.forEach((r2) => {
    const tier = r2.outcome.kind === "accepted" ? r2.outcome.tier : "timeout";
    const pts = r2.outcome.kind === "accepted" ? r2.outcome.points : 0;
    const h2 = Math.max(12, Math.round(pts / 100 * 110));
    ctx.fillStyle = "#08170f";
    ctx.fillRect(x - 6, baseY - h2 - 6, barW + 12, h2 + 12);
    ctx.fillStyle = TIER_HEX[tier];
    ctx.fillRect(x, baseY - h2, barW, h2);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(x, baseY - 6, barW, 6);
    x += barW + gap;
  });
  ctx.fillStyle = "#08170f";
  ctx.fillRect(0, H - 110, W, 110);
  ctx.fillStyle = "#1b3f2c";
  ctx.fillRect(0, H - 110, W, 6);
  const bestTier = record.results.reduce((best, r2) => {
    if (r2.outcome.kind !== "accepted") return best;
    return !best || TIERS[r2.outcome.tier].points > TIERS[best].points ? r2.outcome.tier : best;
  }, null);
  ctx.font = `600 36px ${pixel}`;
  ctx.textAlign = "left";
  ctx.fillStyle = "#d9a93e";
  ctx.fillText(record.relaxed ? "relaxed timer" : bestTier ? `best: ${TIERS[bestTier].label}` : "", 60, H - 45);
  ctx.textAlign = "right";
  ctx.fillStyle = "#f4eedd";
  ctx.fillText(url, W - 60, H - 45);
  return new Promise((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error("toBlob failed")), "image/png"));
}

// web/src/share-text.ts
function challengeUrl(base, record) {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  url.searchParams.set("vs", String(record.elevationFt));
  url.searchParams.set("c", String(record.climbNumber));
  return url.toString();
}
function parseChallenge(search) {
  const q = new URLSearchParams(search);
  const ft2 = Number(q.get("vs"));
  const climbNumber = Number(q.get("c"));
  if (!Number.isInteger(ft2) || ft2 < 0 || ft2 > GAME_CONFIG.summitFt) return null;
  if (!Number.isInteger(climbNumber) || climbNumber < 1 || climbNumber > 1e5) return null;
  return { ft: ft2, climbNumber };
}
function compareToChallenge(mine, theirs) {
  const d = Math.abs(mine - theirs);
  const fmt = (n) => n.toLocaleString("en-US");
  if (d === 0) return `Dead even with your friend at ${fmt(theirs)} ft.`;
  return mine > theirs ? `You beat your friend\u2019s ${fmt(theirs)} ft by ${fmt(d)} ft.` : `${fmt(d)} ft short of your friend\u2019s ${fmt(theirs)} ft.`;
}
function resultText(record, opts) {
  const rank = CLIMB_RANKS.find((r2) => r2.id === record.rankId)?.label ?? "";
  const pines = record.results.filter((r2) => r2.outcome.kind === "accepted" && r2.outcome.tier === "lone_pine").length;
  const landmark = highestReached(record.elevationFt);
  const lines = [
    `Dartillion #${record.climbNumber} \xB7 ${record.elevationFt.toLocaleString("en-US")} ft`,
    profileGlyphs(record.results),
    pines ? `${rank} \xB7 ${pines} Lone Pine${pines === 1 ? "" : "s"}` : rank
  ];
  if (landmark.kind !== "start" && landmark.kind !== "rank") lines.push(`Passed: ${landmark.label}`);
  if (opts.streak >= 2) lines.push(`${opts.streak}-day streak`);
  if (record.relaxed) lines.push("relaxed timer");
  lines.push(`Beat my climb: ${challengeUrl(opts.baseUrl, record)}`);
  return lines.join("\n");
}

// web/src/share.ts
function resultText2(record, streak = 0) {
  return resultText(record, { baseUrl: location.origin + location.pathname, streak });
}
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}
var canNativeShare = () => typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
async function shareResult(record, streak = 0) {
  const text = resultText2(record, streak);
  if (canNativeShare()) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (e) {
      if (e.name === "AbortError") return "cancelled";
    }
  }
  return await copyText(text) ? "copied" : "failed";
}

// web/src/copy.ts
var FEEDBACK = {
  miss: "Nope.",
  ambiguous: "That\u2019s close to more than one answer. Be more specific.",
  invalid: "Type an answer.",
  too_long: "Too long.",
  network: "Connection trouble. Try again.",
  limit: "Maybe it\u2019s time to stop guessing. Prompt out of tries."
};
var TIER_LINES = {
  prospie: ["You definitely own a Patagonia vest.", "That answer came with a lanyard.", "Peaked at orientation. Respectfully."],
  tour_guide: ["Said while walking backwards.", "Fun fact: everyone knows that fun fact.", "You\u2019d say this to a prospie\u2019s parents."],
  trippee: ["Still smells faintly of the Lodj.", "You\u2019ve done the Salty Dog Rag. Badly.", "A first-year who just found the second floor of Collis."],
  uga: ["You actually survived a winter D-Plan.", "You have a strong opinion about FoCo\u2019s dark side.", "You know which Novack outlets work."],
  croo: ["You\u2019ve sung at the Lodj and meant it.", "This answer has a DOC cabin key.", "Your boots have seen Moosilauke in March."],
  lone_pine: ["The Lone Pine. Nobody else is up here."]
};
var TIMEOUT_LINES = ["You froze. Very February of you.", "The bus to the Lodj left without you.", "The moose sat down. So did you."];
var MISS_LINES = ["Not even a Hanover rumor.", "Cornell would\u2019ve taken that.", "That\u2019s not on any map of Hanover.", "The moose winced.", "Back to the Lodj with that one.", "Bold guess. Wrong mountain."];
var RIVAL_LINES = [
  ["harvard", "Wrong school, wrong state, wrong vibe."],
  ["yale", "Yale? On this mountain? Bold."],
  ["princeton", "Princeton doesn\u2019t have a Lodj."],
  ["cornell", "Even Cornell said no to that one."],
  ["brown", "Brown says there are no wrong answers. We do."],
  ["columbia", "Columbia is a subway stop, not an answer."],
  ["penn", "Penn would\u2019ve given partial credit. We won\u2019t."]
];
function hash(s) {
  let h2 = 2166136261;
  for (let i = 0; i < s.length; i++) h2 = Math.imul(h2 ^ s.charCodeAt(i), 16777619);
  return h2 >>> 0;
}
function tierLine(tier, seed) {
  const lines = TIER_LINES[tier];
  return lines[hash(seed) % lines.length];
}
function timeoutLine(seed) {
  return TIMEOUT_LINES[hash(seed) % TIMEOUT_LINES.length];
}
var lastMiss = -1;
function missLine(input) {
  const words = input.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, " ").split(/\s+/);
  const rival = RIVAL_LINES.find(([name]) => words.includes(name));
  if (rival) return rival[1];
  let i = Math.floor(Math.random() * MISS_LINES.length);
  if (i === lastMiss) i = (i + 1) % MISS_LINES.length;
  lastMiss = i;
  return MISS_LINES[i];
}
var fmtFeet = (ft2) => `${ft2.toLocaleString("en-US")} ft`;
function fmtCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1e3));
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor(s % 3600 / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

// src/schedule/dateKey.ts
var DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
var pad = (n) => String(n).padStart(2, "0");
function isDateKey(value) {
  const m = DATE_KEY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}
function parse(key) {
  if (!isDateKey(key)) throw new Error(`Not a date key: ${key}`);
  const [y, m, d] = key.split("-").map(Number);
  return [y, m, d];
}
function addDays(key, days) {
  const [y, m, d] = parse(key);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
function daysBetween(from, to) {
  const [y1, m1, d1] = parse(from);
  const [y2, m2, d2] = parse(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5);
}

// web/src/stats.ts
function computeStats(records, todayKey) {
  const keys = Object.keys(records).filter((k) => daysBetween(k, todayKey) >= 0).sort();
  const tiers = Object.fromEntries([...TIER_IDS, "timeout"].map((t) => [t, 0]));
  let bestStreak = 0;
  let run = 0;
  let prev = null;
  let elevationSum = 0;
  let bestElevation = 0;
  let summits = 0;
  let lonePines = 0;
  for (const key of keys) {
    const r2 = records[key];
    run = prev !== null && daysBetween(prev, key) === 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    prev = key;
    elevationSum += r2.elevationFt;
    bestElevation = Math.max(bestElevation, r2.elevationFt);
    if (r2.total >= r2.maxPoints && r2.maxPoints > 0) summits += 1;
    for (const res of r2.results) {
      if (res.outcome.kind === "timeout") tiers.timeout += 1;
      else {
        tiers[res.outcome.tier] += 1;
        if (res.outcome.tier === "lone_pine") lonePines += 1;
      }
    }
  }
  const playedToday = Boolean(records[todayKey]);
  let currentStreak = 0;
  let cursor = playedToday ? todayKey : addDays(todayKey, -1);
  while (records[cursor]) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }
  return {
    played: keys.length,
    currentStreak,
    bestStreak,
    summits,
    lonePines,
    bestElevation,
    averageElevation: keys.length ? Math.round(elevationSum / keys.length) : 0,
    tiers,
    playedToday
  };
}

// web/src/ui/dom.ts
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === void 0 || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "class") {
      el.className = String(value);
    } else if (value === true) {
      el.setAttribute(key, "");
    } else {
      el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}
function append(parent, children) {
  for (const child of children) {
    if (child === null || child === void 0 || child === false) continue;
    parent.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
}
function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}
function svg(markup) {
  const tpl = document.createElement("template");
  tpl.innerHTML = markup.trim();
  return tpl.content.firstElementChild;
}
var prefersReducedMotion = () => document.documentElement.classList.contains("reduce-motion") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// web/src/sheets.ts
function howToBody(answerSeconds, promptCount) {
  return h(
    "div",
    { class: "howto" },
    h(
      "ol",
      { class: "howto__rules" },
      h("li", {}, `${promptCount} daily Dartmouth prompts. Each one names a category.`),
      h("li", {}, `You have ${answerSeconds} seconds to answer. Don't be slow.`),
      h("li", {}, "Any valid answer climbs. Rarer answers climb higher."),
      h("li", {}, "One climb per day, new every midnight - Hanover time.")
    ),
    h("h3", {}, "Who would say that?"),
    h(
      "ul",
      { class: "howto__tiers" },
      ...TIER_IDS.map((t) => h(
        "li",
        {},
        h("span", { class: "tier-chip", "data-tier": t, style: `--chip: var(--tier-${t})` }, `${TIERS[t].label} +${TIERS[t].points}`),
        " ",
        TIERS[t].blurb
      ))
    ),
    h("h3", {}, "The climb"),
    h("p", {}, "Points become elevation on Mount Moosilauke. A perfect day lands on the 4,802-foot summit."),
    h("p", { class: "howto__ranks" }, CLIMB_RANKS.map((r2) => r2.label).join(", then "), "."),
    h("h3", {}, "Fine print"),
    h("p", {}, "Rarity is estimated from documented signals about how well known each answer is, until enough people have played to measure it. Spelling, capitals and punctuation don\u2019t matter, and small typos are forgiven on longer answers.")
  );
}
function statsBody(store2, todayKey) {
  const s = computeStats(store2.data.records, todayKey);
  const stat = (value, label) => h("div", { class: "stat" }, h("span", { class: "stat__value" }, String(value)), h("span", { class: "stat__label" }, label));
  if (s.played === 0) {
    return h("div", { class: "stats stats--empty" }, h("p", {}, "No climbs yet. Your first one starts your trail days."));
  }
  const max = Math.max(1, ...Object.values(s.tiers));
  return h(
    "div",
    { class: "stats" },
    h(
      "div",
      { class: "stats__grid" },
      stat(s.currentStreak, s.currentStreak === 1 ? "Trail day" : "Trail days"),
      stat(s.bestStreak, "Best streak"),
      stat(s.played, s.played === 1 ? "Climb" : "Climbs"),
      stat(s.lonePines, s.lonePines === 1 ? "Lone Pine" : "Lone Pines"),
      stat(fmtFeet(s.bestElevation), "Highest"),
      stat(fmtFeet(s.averageElevation), "Average")
    ),
    h("h3", {}, "Every answer you\u2019ve landed"),
    h(
      "ul",
      { class: "stats__tiers" },
      ...[...TIER_IDS, "timeout"].map((t) => {
        const n = s.tiers[t];
        const label = t === "timeout" ? "Out of time" : TIERS[t].label;
        return h(
          "li",
          { style: `--chip: var(--tier-${t}); --w: ${n / max * 100}%` },
          h("span", { class: "stats__tier-label" }, label),
          h("span", { class: "stats__tier-bar" }),
          h("span", { class: "stats__tier-n" }, String(n))
        );
      })
    ),
    s.summits ? h("p", {}, `Summits: ${s.summits}.`) : null,
    lonePineCollection(store2),
    store2.persistent ? null : h("p", { class: "stats__warn" }, "This browser isn\u2019t saving data, so these reset on reload.")
  );
}
function settingsBody(settings, opts) {
  const toggle = (id, label, hint, checked, disabled, fn) => {
    const input = h("input", { type: "checkbox", id, class: "switch__input", role: "switch" });
    input.checked = checked;
    input.disabled = disabled;
    input.addEventListener("change", () => fn(input.checked));
    return h(
      "div",
      { class: "switch" },
      input,
      h("label", { for: id, class: "switch__label" }, h("span", { class: "switch__title" }, label), h("span", { class: "switch__hint" }, hint))
    );
  };
  return h(
    "div",
    { class: "settings" },
    toggle("set-sound", "Sound", "Little knocks, thuds and a bell for Lone Pines.", settings.sound, false, (v) => opts.onChange({ sound: v })),
    toggle(
      "set-relaxed",
      "Relaxed timer",
      opts.relaxedLocked ? "Plus 15 seconds a prompt. You\u2019ve started today\u2019s climb, so this applies from tomorrow." : "Plus 15 seconds a prompt. Shown on your shared result.",
      settings.relaxed,
      false,
      (v) => opts.onChange({ relaxed: v })
    ),
    toggle("set-motion", "Reduce motion", "Calms snowfall, shakes and fireworks. Follows your device setting when off.", settings.motion === "reduce", false, (v) => opts.onChange({ motion: v ? "reduce" : "system" }))
  );
}
function lonePineCollection(store2) {
  const found = [];
  for (const r2 of Object.values(store2.data.records)) {
    r2.reveals?.forEach((rv, i) => {
      if (rv.lonePine.foundIt) found.push({ date: r2.dateKey, answer: rv.lonePine.canonical, prompt: r2.prompts[i]?.text ?? "" });
    });
  }
  if (!found.length) return h("p", { class: "stats__pines-empty" }, "No Lone Pines yet. Each prompt hides one; the reveal shows where.");
  found.sort((a, b) => a.date < b.date ? 1 : -1);
  return h(
    "div",
    {},
    h("h3", {}, "Your Lone Pines"),
    h("ul", { class: "stats__pines" }, ...found.map((f) => h("li", {}, h("strong", {}, f.answer), h("span", {}, ` ${f.prompt}`))))
  );
}

// web/src/screens/status.ts
function loadingScreen(message = "Lacing up\u2026") {
  const el = h(
    "section",
    { class: "screen screen--status", "aria-busy": "true" },
    h("div", { class: "loader", role: "img", "aria-label": "Loading" }, h("i"), h("i"), h("i")),
    h("p", { class: "status__text" }, message)
  );
  return { key: "loading", el };
}
function errorScreen(title, message, action) {
  const button = action ? h("button", { class: "btn", type: "button" }, action.label) : null;
  button?.addEventListener("click", action.run);
  const el = h(
    "section",
    { class: "screen screen--status" },
    h("div", { class: "frame frame--night status__card" }, h("h1", { class: "status__title" }, title), h("p", {}, message), button)
  );
  return { key: `error:${title}`, el, focusTarget: () => button };
}

// web/src/screens/prompt.ts
var FIRST_DROP_DELAY_MS = 450;
function promptScreen(climb, onSubmitted, fx) {
  const index = climb.index;
  const prompt = climb.prompts[index];
  const total = climb.prompts.length;
  const seconds = Math.round(climb.answerMs / 1e3);
  const clock = h("span", { class: "clock", role: "timer", "aria-live": "off" }, String(seconds));
  const fill = h("i", { class: "timer__fill" });
  const ready = h("span", { class: "timer__ready" });
  const timer2 = h("div", { class: "timer", "aria-hidden": "true" }, h("span", { class: "timer__lamp" }), h("span", { class: "timer__track" }, fill, ready));
  const input = h("input", {
    class: "answer__input",
    id: "answer",
    type: "text",
    name: "answer",
    autocomplete: "off",
    autocapitalize: "none",
    autocorrect: "off",
    spellcheck: "false",
    enterkeyhint: "go",
    maxlength: "60",
    size: "1",
    "aria-describedby": "answer-feedback",
    placeholder: "Type an answer"
  });
  const go = h("button", { class: "btn answer__go", type: "submit" }, "Climb");
  const ghostTyped = h("span", { style: "color: transparent" });
  const ghostFix = h("span", { class: "answer__fix" });
  const ghost = h("span", { class: "answer__ghost", "aria-hidden": "true", style: "display: none" }, ghostTyped, ghostFix);
  const feedback = h("p", { class: "answer__feedback", id: "answer-feedback", "aria-live": "polite" });
  const form = h(
    "form",
    { class: "answer", novalidate: true, autocomplete: "off" },
    h("label", { class: "sr-only", for: "answer" }, "Your answer"),
    input,
    ghost,
    go
  );
  const scopeText = prompt.scope ?? "";
  const scope = h("p", { class: "prompt-card__scope", id: `scope-${index}` }, scopeText);
  let hintEl = null;
  if (prompt.hint && scopeText) {
    const toggle = h(
      "button",
      { class: "hint", type: "button", "aria-expanded": "false", "aria-controls": `scope-${index}` },
      h("b", { "aria-hidden": "true" }, "i"),
      prompt.hint
    );
    scope.hidden = true;
    toggle.addEventListener("click", () => {
      const open = scope.hidden;
      scope.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      input.focus({ preventScroll: true });
    });
    hintEl = toggle;
  } else if (prompt.hint) {
    hintEl = h("p", { class: "hint hint--static" }, prompt.hint);
  }
  let lastInput = "";
  input.addEventListener("input", () => climb.clearSuggestion());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (climb.phase !== "answering" || climb.submitting) return;
    const sug = climb.suggestion;
    lastInput = input.value;
    onSubmitted(sug && sug.index === index ? sug.canonical : input.value);
  });
  const card = h(
    "div",
    { class: "prompt-card" },
    h("p", { class: "sr-only" }, `Prompt ${index + 1} of ${total}`),
    h("h1", { class: "prompt-card__text", id: "prompt-text" }, prompt.text),
    hintEl,
    scopeText && !hintEl ? scope : null,
    hintEl && scopeText ? scope : null,
    form,
    h("div", { class: "timer-row" }, timer2, clock)
  );
  input.addEventListener("keydown", (e) => {
    if (e.key.length !== 1 && e.key !== "Backspace") return;
    card.classList.remove("knock");
    void card.offsetWidth;
    card.classList.add("knock");
    fx.key();
  });
  const hang = h("div", { class: `sign-hang${index === 0 ? " sign-hang--first" : ""}` }, card);
  const el = h("section", { class: "screen screen--prompt", "aria-labelledby": "prompt-text" }, hang, feedback);
  const dropDelay = index === 0 ? FIRST_DROP_DELAY_MS : 0;
  const thud = setTimeout(() => fx.thud(), dropDelay + 420);
  const placeGhost = () => {
    if (getComputedStyle(form).position === "static") form.style.position = "relative";
    const cs = getComputedStyle(input);
    const left = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
    const right = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth);
    Object.assign(ghost.style, {
      position: "absolute",
      left: `${input.offsetLeft + left}px`,
      top: `${input.offsetTop}px`,
      width: `${Math.max(0, input.offsetWidth - left - right)}px`,
      height: `${input.offsetHeight}px`,
      display: "flex",
      alignItems: "center",
      justifyContent: cs.textAlign === "center" ? "center" : "flex-start",
      whiteSpace: "pre",
      overflow: "hidden",
      pointerEvents: "none",
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing
    });
  };
  let lastWhole = -1;
  let lastFeedback = null;
  let lastSuggestion = null;
  let announced5 = false;
  const showFeedback = (kind, text, tone) => {
    feedback.dataset.kind = kind;
    feedback.dataset.tone = tone;
    feedback.replaceChildren(...kind === "miss" ? [h("b", {}, FEEDBACK.miss), " ", text] : [text]);
    feedback.classList.remove("is-on");
    void feedback.offsetWidth;
    feedback.classList.add("is-on");
  };
  const refresh = () => {
    const answering = climb.phase === "answering";
    card.dataset.phase = climb.phase;
    go.disabled = !answering || climb.submitting;
    go.replaceChildren(climb.submitting ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : "Climb");
    go.setAttribute("aria-label", climb.submitting ? "Checking" : "Submit answer");
    const sug = climb.suggestion && climb.suggestion.index === index ? climb.suggestion : null;
    if (sug !== lastSuggestion) {
      lastSuggestion = sug;
      if (sug) {
        ghostTyped.textContent = input.value;
        ghostFix.textContent = `  \u2192  ${sug.canonical}`;
        placeGhost();
        const live = document.getElementById("live");
        if (live) live.textContent = `${sug.typed} will be read as ${sug.canonical}. Press Enter again to confirm, or edit it.`;
      } else {
        ghost.style.display = "none";
      }
    }
    const fb = climb.feedback;
    if (fb !== lastFeedback) {
      lastFeedback = fb;
      if (!fb) {
        feedback.textContent = "";
        feedback.dataset.kind = "";
        feedback.classList.remove("is-on");
      } else if (fb === "miss") {
        showFeedback("miss", missLine(lastInput), "miss");
      } else {
        showFeedback(fb, FEEDBACK[fb], fb === "ambiguous" || fb === "invalid" ? "info" : "miss");
      }
      if (fb === "miss" || fb === "ambiguous") {
        hang.classList.remove("swing");
        void hang.offsetWidth;
        hang.classList.add("swing");
        input.select();
      }
    }
  };
  const frame = (now) => {
    const left = climb.phase === "answering" ? climb.timeLeft(now) : climb.answerMs;
    const whole = Math.ceil(left / 1e3);
    fill.style.transform = `scaleX(${Math.max(0, left / climb.answerMs)})`;
    if (whole !== lastWhole) {
      lastWhole = whole;
      clock.textContent = String(whole);
      const low = climb.phase === "answering" && whole <= 5;
      card.dataset.low = String(low);
      if (low && !announced5) {
        announced5 = true;
        clock.setAttribute("aria-label", "5 seconds left");
        const live = document.getElementById("live");
        if (live) live.textContent = "5 seconds left";
      }
    }
    const since = climb.submittedAt;
    const checking = since !== null && now - since > 700;
    if (checking !== (feedback.dataset.kind === "checking")) {
      if (checking) {
        showFeedback("checking", "New one? Checking it\u2026", "info");
      } else if (feedback.dataset.kind === "checking") {
        feedback.textContent = "";
        feedback.dataset.kind = "";
        feedback.classList.remove("is-on");
        lastFeedback = null;
        refresh();
      }
    }
    ready.textContent = climb.phase === "read_in" ? `Clock starts in ${Math.max(1, Math.ceil(climb.readInLeft(now) / 1e3))}` : "";
  };
  refresh();
  return {
    key: `prompt:${index}`,
    el,
    refresh,
    frame,
    focusTarget: () => input,
    destroy: () => clearTimeout(thud)
  };
}

// web/src/ui/tier-icons.ts
var ICONS = {
  // A lanyard and ID card
  prospie: { p: { r: "#2e6b4a", k: "#2a1a0e", w: "#fffaf0", g: "#8aa595" }, a: ["..r......r..", "...r....r...", "....r..r....", ".....rr.....", "....kkkk....", "..kkkkkkkk..", "..kwwwwwwk..", "..kwggwwwk..", "..kwggwkkk..", "..kwwwwwwk..", "..kwwkkkwk..", "..kkkkkkkk.."] },
  // The tour guide's pennant
  tour_guide: { p: { k: "#2a1a0e", Y: "#d9a93e", y: "#a97c1f" }, a: ["..k.........", "..kYYYY.....", "..kYYYYYY...", "..kYYYYYYYy.", "..kYYYYYYy..", "..kYYYYy....", "..kyy.......", "..k.........", "..k.........", "..k.........", ".kkk........", ".kkk........"] },
  // A Trips thermos
  trippee: { p: { k: "#2a1a0e", R: "#c8553d", G: "#2f7a4a", g: "#8fe0a6" }, a: ["....kkkk....", "....kRRk....", "...kkkkkk...", "...kGGGGk...", "...kgGGGk...", "...kgGGGk...", "...kGGGGk...", "...kgGGGk...", "...kGGGGk...", "...kGGGGk...", "...kkkkkk...", "............"] },
  // A hiking boot
  uga: { p: { k: "#2a1a0e", B: "#7a5634", b: "#a8794a", l: "#fffaf0", T: "#141414" }, a: ["..kkkk......", "..kbBk......", "..kbBk......", "..kblk......", "..kbBk......", "..kbBkkk....", "..kbBBBBk...", "..kbBBBBBk..", "..kbBBBBBBk.", ".kkkkkkkkkk.", ".kTkTkTkTkk.", "............"] },
  // A Lodj lantern
  croo: { p: { k: "#2a1a0e", Y: "#a97c1f", L: "#f2c14e", W: "#fff6c0" }, a: ["....kkkk....", "...k....k...", "...kkkkkk...", "..kYYYYYYk..", "..kYLLLLYk..", "..kYLWWLYk..", "..kYLWWLYk..", "..kYLLLLYk..", "..kYYYYYYk..", "...kkkkkk...", "....kkkk....", "............"] },
  // The Lone Pine
  lone_pine: { p: { Y: "#ffd24a", y: "#c99630", k: "#5e4428" }, a: [".....Y......", "....YYy.....", "....YYy.....", "...YYYyy....", "....YYy.....", "...YYYyy....", "..YYYYyyy...", "...YYYyy....", "..YYYYyyy...", ".YYYYYyyyy..", ".....k......", "....kkk....."] },
  // An hourglass
  timeout: { p: { k: "#2a1a0e", S: "#d9a93e" }, a: ["..kkkkkkkk..", "...kSSSSk...", "...kSSSSk...", "....kSSk....", ".....kk.....", ".....kk.....", "....k..k....", "...k.SS.k...", "...kSSSSk...", "..kkkkkkkk..", "............", "............"] }
};
function tierIcon(tier) {
  const NS = "http://www.w3.org/2000/svg";
  const svg2 = document.createElementNS(NS, "svg");
  svg2.setAttribute("viewBox", "0 0 12 12");
  svg2.setAttribute("class", "stamp__icon");
  svg2.setAttribute("aria-hidden", "true");
  svg2.setAttribute("shape-rendering", "crispEdges");
  const icon = ICONS[tier];
  icon.a.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      const r2 = document.createElementNS(NS, "rect");
      r2.setAttribute("x", String(x));
      r2.setAttribute("y", String(y));
      r2.setAttribute("width", "1");
      r2.setAttribute("height", "1");
      r2.setAttribute("fill", icon.p[ch] ?? "#000");
      svg2.append(r2);
    });
  });
  return svg2;
}

// web/src/screens/stamp.ts
var AUTO_ADVANCE_MS = 6500;
var COUNT_MS = 1700;
var TIER_GLOW = {
  prospie: "#c9d4cc",
  tour_guide: "#e6c88e",
  trippee: "#8fe0a6",
  uga: "#6fe3d6",
  croo: "#c2a8ff",
  lone_pine: "#ffd24a"
};
function tierGuides(totalBefore, promptCount, hit) {
  const max = maxPointsFor(promptCount);
  const out = [];
  let summitHit = null;
  for (const id of TIER_IDS) {
    const ft2 = elevationFt(totalBefore + TIERS[id].points, max);
    if (ft2 >= GAME_CONFIG.summitFt) {
      summitHit = (summitHit ?? false) || id === hit;
      continue;
    }
    out.push({ ft: ft2, label: `+${TIERS[id].points} ${TIERS[id].label}`, color: TIER_GLOW[id], hit: id === hit, tier: id });
  }
  if (summitHit !== null) out.push({ ft: GAME_CONFIG.summitFt, label: "Summit", color: TIER_GLOW.lone_pine, hit: summitHit, tier: "summit" });
  return out;
}
function stampScreen(climb, opts) {
  const { fx } = opts;
  const index = climb.index;
  const result = climb.results[index];
  const last = index + 1 >= climb.prompts.length;
  const prompt = climb.prompts[index];
  const accepted = result.outcome.kind === "accepted" ? result.outcome : null;
  const tier = accepted ? TIERS[accepted.tier] : null;
  const tierId = accepted?.tier ?? "timeout";
  const n = climb.prompts.length;
  const beforeSummary = summarize(climb.results.slice(0, index), n);
  const before = beforeSummary.elevationFt;
  const after = summarize(climb.results.slice(0, index + 1), n).elevationFt;
  const gained = after - before;
  const crossed = passed(before, after);
  const upNext = nextAbove(after);
  const reduced = prefersReducedMotion();
  const line = accepted ? climb.lastRoast ?? tierLine(accepted.tier, `${prompt.id}:${accepted.answerId}`) : timeoutLine(prompt.id);
  const counter = h("span", { class: "stamp__elev-value" }, before.toLocaleString("en-US"));
  const badge = h(
    "div",
    { class: "stamp__badge", "data-tier": tierId, style: `--chip: var(--tier-${tierId})` },
    h("span", { class: "stamp__tier" }, tier ? tier.label : "Out of time")
  );
  const landmark = crossed.length ? h("p", { class: "stamp__landmark" }, h("span", { class: "stamp__landmark-kicker" }, "Passed"), " ", crossed[crossed.length - 1].label) : upNext ? h("p", { class: "stamp__landmark stamp__landmark--next" }, h("span", { class: "stamp__landmark-kicker" }, "Next"), " ", `${upNext.label}, ${(upNext.ft - after).toLocaleString("en-US")} ft up`) : null;
  const error = h("p", { class: "stamp__error", role: "alert" });
  const card = h(
    "div",
    { class: "frame stamp", "data-result": accepted ? "accepted" : "timeout", "data-landed": "false" },
    tierIcon(tierId),
    badge,
    h(
      "div",
      { class: "stamp__deltas" },
      h("span", { class: "stamp__points" }, accepted ? `+${accepted.points} pts` : "+0 pts"),
      h("span", { class: "stamp__gain" }, gained > 0 ? `+${gained.toLocaleString("en-US")} ft` : "Holding"),
      h("span", { class: "stamp__elev" }, counter, " ft")
    ),
    accepted ? h("p", { class: "stamp__answer" }, climb.lastCorrected ? "Read as " : "You said ", h("strong", {}, accepted.canonical)) : null,
    h("p", { class: "stamp__line" }, line),
    climb.lastJudged ? h("p", { class: "stamp__judged" }, "New answer: not on our list yet, so the trail judge checked it.") : null,
    landmark,
    climb.resumedTimeout ? h("p", { class: "stamp__note" }, "You left mid-prompt, so it counted as out of time.") : null,
    error
  );
  const meter = h("span", { class: "stamp__meter", "aria-hidden": "true" });
  const next = h("button", { class: "btn stamp__next", type: "button" });
  const pts = h("span", { class: "climb-chip climb-chip--pts", style: `--c: ${accepted ? TIER_GLOW[accepted.tier] : "#9aa39d"}` }, accepted ? `+${accepted.points}` : "+0");
  const said = accepted ? h("span", { class: "climb-chip climb-chip--said" }, `\u201C${accepted.canonical}\u201D`) : null;
  const beam = h("span", { class: "stamp__beam", "aria-hidden": "true" });
  const guideBox = h("div", { class: "guides", "aria-hidden": "true" });
  const rows = accepted ? tierGuides(beforeSummary.total, n, accepted.tier).map((g) => {
    const el2 = h("span", { class: "guide", style: `--c: ${g.color}` }, g.label);
    guideBox.append(el2);
    return { ...g, el: el2, passed: before >= g.ft };
  }) : [];
  fx.setGuides(rows.length ? rows.map((r2) => ({ ft: r2.ft, color: r2.color, hit: r2.hit })) : null);
  const el = h("section", {
    class: "screen screen--stamp",
    "aria-label": `${tier ? tier.label : "Out of time"}. Now at ${after.toLocaleString("en-US")} feet.`
  }, guideBox, beam, said, pts, card, next, meter);
  next.append(h("span", { class: "stamp__next-label" }), h("kbd", { "aria-hidden": "true" }, "Enter"));
  next.addEventListener("click", () => {
    cancelAuto();
    opts.onNext();
  });
  let autoTimer;
  let landedAt = 0;
  const cancelAuto = () => {
    clearTimeout(autoTimer);
    autoTimer = void 0;
    meter.hidden = true;
  };
  const onAnyInput = () => cancelAuto();
  document.addEventListener("pointerdown", onAnyInput, true);
  document.addEventListener("keydown", onAnyInput, true);
  const land = () => {
    if (card.dataset.landed === "true") return;
    card.dataset.landed = "true";
    el.dataset.landed = "true";
    landedAt = performance.now();
    for (const r2 of rows) r2.el.classList.toggle("guide--hit", r2.hit);
    fx.setGuides(rows.length ? rows.map((r2) => ({ ft: r2.ft, color: r2.color, hit: r2.hit })) : null);
    setTimeout(() => fx.stamp(), reduced ? 0 : 520);
    if (opts.autoAdvance && !climb.resumedTimeout && !climb.error) {
      meter.hidden = false;
      meter.style.setProperty("--ms", `${AUTO_ADVANCE_MS}ms`);
      autoTimer = setTimeout(opts.onNext, AUTO_ADVANCE_MS);
    }
  };
  meter.hidden = true;
  if (!accepted) land();
  const refresh = () => {
    const busy = climb.busy === "starting";
    next.disabled = busy;
    const label = next.querySelector(".stamp__next-label");
    label.replaceChildren(busy ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : climb.error ? "Try again" : last ? "Reach the summit" : "Next prompt");
    error.textContent = climb.error ?? "";
    if (climb.error) cancelAuto();
  };
  refresh();
  const unsubscribe = fx.onFrame((view) => {
    const x = Math.round(view.mooseX);
    pts.style.transform = `translate(${x}px, ${Math.round(view.mooseTop - 10)}px) translate(-50%, -100%)`;
    said?.style.setProperty("transform", `translate(${x}px, ${Math.round(view.mooseFeet + 8)}px) translate(-50%, 0)`);
    next.style.transform = `translate(${x}px, ${Math.round(view.mooseFeet + 42)}px) translate(-50%, 0)`;
    meter.style.transform = next.style.transform;
    const cardBottom = card.getBoundingClientRect().bottom;
    beam.style.transform = `translate(${x}px, ${Math.round(cardBottom)}px)`;
    beam.style.height = `${Math.max(0, Math.round(view.mooseTop - 12 - cardBottom))}px`;
    rows.forEach((r2, i) => {
      r2.el.style.transform = `translateY(${Math.round(view.yForFt(r2.ft))}px) translateY(-50%)`;
      if (!r2.passed && view.ft >= r2.ft) {
        r2.passed = true;
        r2.el.classList.add("guide--passed");
        fx.guide(i);
      }
    });
  });
  const startedAt = performance.now();
  let lastShown = -1;
  const frame = () => {
    const f = reduced ? 1 : Math.min(1, (performance.now() - startedAt) / COUNT_MS);
    const eased = f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
    const value = Math.round(before + gained * eased);
    if (value !== lastShown) {
      lastShown = value;
      counter.textContent = value.toLocaleString("en-US");
    }
    if (f >= 1) land();
    if (landedAt && !meter.hidden) meter.style.setProperty("--done", String(Math.min(1, (performance.now() - landedAt) / AUTO_ADVANCE_MS)));
  };
  const destroy = () => {
    cancelAuto();
    unsubscribe();
    document.removeEventListener("pointerdown", onAnyInput, true);
    document.removeEventListener("keydown", onAnyInput, true);
    fx.setGuides(null);
  };
  return { key: `stamp:${index}`, el, refresh, frame, focusTarget: () => next, destroy };
}

// web/src/screens/reveal-list.ts
var PAGE = 100;
var RAREST_FIRST = [...TIER_IDS].sort((a, b) => TIERS[b].points - TIERS[a].points);
var fold = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
function revealList(initial, onRetry) {
  let state = initial;
  let openIndex = -1;
  let filter = null;
  let query = "";
  let shown = PAGE;
  const el = h("ol", { class: "frame rv" });
  const render = () => {
    const active = document.activeElement;
    const keepSearch = active instanceof HTMLInputElement && active.classList.contains("rv__search");
    el.replaceChildren(...state.rounds.map(roundEl));
    if (keepSearch) {
      const box = el.querySelector(".rv__search");
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }
  };
  const setOpen = (i, scroll) => {
    openIndex = i;
    filter = null;
    query = "";
    shown = PAGE;
    render();
    if (scroll && i >= 0) el.querySelector(`#rv-row-${i}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  function roundEl(r2, i) {
    const isOpen = openIndex === i;
    const tier = r2.yours?.tier ?? "timeout";
    const chip = h(
      "span",
      { class: "tier-chip", "data-tier": tier, style: `--chip: var(--tier-${tier})${tier === "timeout" ? "; color: var(--snow)" : ""}` },
      r2.yours ? TIERS[r2.yours.tier].label : "Out of time"
    );
    const head = h(
      "button",
      {
        class: "rv__row",
        id: `rv-row-${i}`,
        type: "button",
        "aria-expanded": String(isOpen),
        "aria-controls": `rv-panel-${i}`
      },
      h("span", { class: "rv__num" }, String(i + 1)),
      h(
        "span",
        { class: "rv__main" },
        h("span", { class: "rv__prompt" }, r2.promptText),
        h(
          "span",
          { class: "rv__line" },
          r2.yours ? h("span", { class: "rv__yours" }, r2.yours.canonical) : h("span", { class: "rv__yours rv__yours--none" }, "No answer"),
          chip
        )
      ),
      h("span", { class: "rv__pts" }, r2.yours ? `+${r2.yours.points}` : "0"),
      h("span", { class: "rv__chev", "aria-hidden": "true" })
    );
    head.addEventListener("click", () => setOpen(isOpen ? -1 : i, false));
    return h("li", { class: "rv__round", "data-open": String(isOpen) }, head, isOpen ? panelEl(r2, i) : null);
  }
  function panelEl(r2, i) {
    const panel = h("div", { class: "rv__panel", id: `rv-panel-${i}`, role: "region", "aria-labelledby": `rv-row-${i}` });
    const bank = r2.bank;
    if (!bank) {
      if (state.loading) {
        panel.append(h("p", { class: "rv__status" }, h("span", { class: "loader", "aria-hidden": "true" }, h("i"), h("i"), h("i")), " Unrolling the trail map\u2026"));
      } else {
        const retry = h("button", { class: "btn btn--parchment", type: "button" }, "Try again");
        retry.addEventListener("click", onRetry);
        panel.append(h("p", { class: "rv__status" }, state.error ?? "The answers didn\u2019t load."), retry);
      }
      return panel;
    }
    const counts = new Map(bank.tiers.map((t) => [t.tier, t.count]));
    const chipBtn = (id, text, count) => {
      const b = h(
        "button",
        { class: "rv__chip", type: "button", "aria-pressed": String(filter === id), style: id ? `--chip: var(--tier-${id})` : null },
        text,
        h("span", { class: "rv__chip-n" }, count.toLocaleString("en-US"))
      );
      b.addEventListener("click", () => {
        filter = id;
        shown = PAGE;
        render();
      });
      return b;
    };
    const chips2 = h(
      "div",
      { class: "rv__chips", role: "group", "aria-label": "Filter by tier" },
      chipBtn(null, "All", bank.total),
      ...RAREST_FIRST.filter((t) => (counts.get(t) ?? 0) > 0).map((t) => chipBtn(t, TIERS[t].label, counts.get(t)))
    );
    const search = h("input", {
      class: "rv__search",
      type: "search",
      placeholder: "Search all answers\u2026",
      "aria-label": "Search all answers",
      autocomplete: "off",
      spellcheck: "false"
    });
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      shown = PAGE;
      render();
    });
    const order = new Map(RAREST_FIRST.map((t, n) => [t, n]));
    const all = [...bank.tiers].sort((a, b) => (order.get(a.tier) ?? 99) - (order.get(b.tier) ?? 99)).flatMap((t) => t.answers.map((name) => ({ name, tier: t.tier })));
    const hidden = bank.tiers.reduce((n, t) => n + t.count - t.answers.length, 0);
    const q = fold(query);
    const matches = all.filter((a) => (!filter || a.tier === filter) && (!q || fold(a.name).includes(q)));
    const mine = r2.yours ? fold(r2.yours.canonical) : null;
    const lp = r2.lonePine;
    const lpSource = lp?.sources[0];
    const list = h(
      "ul",
      { class: "rv__answers" },
      ...matches.slice(0, shown).map((a) => {
        const isMine = mine !== null && fold(a.name) === mine;
        const isPine = lp !== null && a.name === lp.canonical;
        return h(
          "li",
          { class: "rv__answer", "data-mine": String(isMine), style: `--chip: var(--tier-${a.tier})` },
          h("span", { class: "rv__mark", "aria-hidden": "true" }),
          h(
            "span",
            { class: "rv__answer-main" },
            h(
              "span",
              { class: "rv__answer-name" },
              a.name,
              isPine && lp?.detail ? h("span", { class: "rv__detail" }, ` ${lp.detail}`) : null,
              isMine ? h("span", { class: "rv__you" }, "You") : null
            ),
            isPine && lp?.fact ? h("span", { class: "rv__fact" }, lp.fact) : null,
            isPine && lpSource ? h("span", { class: "rv__source" }, "Source: ", h("a", { href: lpSource.url, target: "_blank", rel: "noopener noreferrer" }, lpSource.title)) : null
          ),
          h("span", { class: "rv__answer-pts" }, `+${TIERS[a.tier].points}`, h("span", { class: "sr-only" }, `, ${TIERS[a.tier].label}`))
        );
      })
    );
    list.addEventListener("scroll", () => {
      if (!list.isConnected) return;
      if (shown < matches.length && list.scrollTop + list.clientHeight > list.scrollHeight - 80) {
        const top = list.scrollTop;
        shown += PAGE;
        render();
        const again = el.querySelector(".rv__answers");
        if (again) again.scrollTop = top;
      }
    });
    const foot = h(
      "p",
      { class: "rv__foot" },
      h("span", {}, matches.length === 0 ? `No answers match \u201C${query.trim()}\u201D` : `${Math.min(shown, matches.length).toLocaleString("en-US")} of ${matches.length.toLocaleString("en-US")} answers`),
      h("span", {}, shown < matches.length ? "Scroll for more" : !filter && !q && hidden > 0 ? `${hidden.toLocaleString("en-US")} more kept secret` : "")
    );
    panel.append(chips2, search, list, foot);
    return panel;
  }
  render();
  return {
    el,
    update(next) {
      state = next;
      render();
    },
    open(i) {
      setOpen(i, true);
    }
  };
}

// web/src/screens/summit.ts
function summitScreen(props) {
  const { record } = props;
  const revealState = () => {
    const st = props.revealState();
    const banks = props.extras()?.banks;
    return {
      loading: st.loading,
      error: st.error ?? (st.reveals && !banks ? "The answer list isn\u2019t available for this climb." : null),
      rounds: record.results.map((r2, i) => ({
        promptText: record.prompts[i]?.text ?? "",
        yours: r2.outcome.kind === "accepted" ? { canonical: r2.outcome.canonical, tier: r2.outcome.tier, points: r2.outcome.points } : null,
        bank: banks?.[i] ?? null,
        lonePine: st.reveals?.[i]?.lonePine ?? null
      }))
    };
  };
  const reveals = revealList(revealState(), props.onRetryReveal);
  const rank = CLIMB_RANKS.find((r2) => r2.id === record.rankId) ?? CLIMB_RANKS[0];
  const log = h(
    "ol",
    { class: "climblog", "aria-label": "Your climb, prompt by prompt. Higher is rarer." },
    ...record.results.map((r2, i) => {
      const tier = r2.outcome.kind === "accepted" ? r2.outcome.tier : "timeout";
      const pts = r2.outcome.kind === "accepted" ? r2.outcome.points : 0;
      const label = tier === "timeout" ? "Out of time" : TIERS[tier].label;
      const answer = r2.outcome.kind === "accepted" ? r2.outcome.canonical : "\u2014";
      const pin = h(
        "button",
        { class: "climblog__pin", type: "button", style: `--chip: var(--tier-${tier}); --h: ${Math.max(4, pts)}; --i: ${i}`, "aria-label": `Prompt ${i + 1}: ${label}, ${answer}. See every answer.` },
        h("span", { class: "climblog__rope" }),
        h("span", { class: "climblog__flag" }, `+${pts}`),
        h("span", { class: "climblog__name" }, answer),
        h("span", { class: "climblog__tier" }, label)
      );
      pin.addEventListener("click", () => reveals.open(i));
      return h("li", { class: "climblog__col" }, pin);
    })
  );
  const histogram = h("div", { class: "hist", hidden: true });
  const rankLine = h("p", { class: "summit__top" });
  const btn = (label, cls, fn) => {
    const b = h("button", { class: `btn ${cls}`, type: "button" }, label);
    b.addEventListener("click", fn);
    return b;
  };
  const countdown = h("span", { class: "summit__countdown" }, "--:--:--");
  const newDay = btn("Start today\u2019s climb", "btn--wide", props.onNewDay);
  newDay.hidden = true;
  const shareButtons = h(
    "div",
    { class: "summit__share" },
    props.canNativeShare ? btn("Share", "", props.onShare) : btn("Copy result", "", props.onCopy),
    props.canNativeShare ? btn("Copy", "btn--parchment", props.onCopy) : null,
    btn("Save image", "btn--parchment", props.onSaveImage)
  );
  const heading = h(
    "h1",
    { class: "summit__elev", id: "summit-title", tabindex: "-1" },
    record.elevationFt.toLocaleString("en-US"),
    h("span", { class: "summit__unit" }, " ft")
  );
  const card = h(
    "div",
    { class: "frame frame--night summit", "data-rank": rank.id },
    h(
      "div",
      { class: "summit__head" },
      h(
        "div",
        {},
        h("p", { class: "summit__kicker" }, `Climb #${record.climbNumber}`),
        heading,
        h("p", { class: "summit__points" }, `${record.total} of ${record.maxPoints} points`, record.relaxed ? ", relaxed timer" : "")
      ),
      h(
        "div",
        { class: "summit__badge" },
        h("p", { class: "summit__rank" }, rank.label),
        rankLine
      )
    ),
    histogram,
    h("p", { class: "climblog__title" }, "Climb log", h("span", {}, " \xB7 tap one to see every answer")),
    log,
    chips(record, props.streak),
    props.challengeLine ? h("p", { class: "summit__challenge" }, props.challengeLine) : null,
    shareButtons,
    h("p", { class: "summit__next" }, "Next climb in ", countdown),
    newDay
  );
  const el = h(
    "section",
    { class: "screen screen--summit", "aria-labelledby": "summit-title" },
    card,
    h("h2", { class: "reveals__title" }, "The reveal"),
    h("p", { class: "reveals__hint" }, "Tap a prompt for every answer"),
    reveals.el,
    h("p", { class: "summit__footer" }, btn("Your stats", "btn--quiet", props.onStats))
  );
  let lastReveal = "";
  let histDone = false;
  const refresh = () => {
    const x = props.extras();
    if (x?.distribution && !histDone) {
      histDone = true;
      renderHistogram(histogram, x.distribution, record.elevationFt);
      rankLine.textContent = `Top ${Math.max(1, 100 - x.distribution.percentile)}% today`;
    }
    const st = props.revealState();
    const key = `${st.loading}|${st.error}|${!!st.reveals}|${!!x?.banks}`;
    if (key !== lastReveal) {
      lastReveal = key;
      reveals.update(revealState());
    }
  };
  refresh();
  let lastSecond = -1;
  const frame = (now) => {
    const left = props.nextResetAt - now;
    const s = Math.floor(left / 1e3);
    if (s === lastSecond) return;
    lastSecond = s;
    if (left <= 0) {
      countdown.textContent = "now";
      newDay.hidden = false;
    } else {
      countdown.textContent = fmtCountdown(left);
    }
  };
  return { key: `summit:${record.dateKey}`, el, refresh, frame, focusTarget: () => heading };
}
function chips(record, streak) {
  const pines = record.results.filter((r2) => r2.outcome.kind === "accepted" && r2.outcome.tier === "lone_pine").length;
  const landmark = highestReached(record.elevationFt);
  return h(
    "ul",
    { class: "summit__chips" },
  );
}
function renderHistogram(el, d, youFt) {
  const W2 = 600;
  const H2 = 150;
  const kernel = [1, 2, 3, 2, 1];
  const smooth = d.bins.map((_, i) => {
    let sum = 0;
    let wsum = 0;
    kernel.forEach((k, j) => {
      const v = d.bins[i + j - 2];
      if (v !== void 0) {
        sum += v * k;
        wsum += k;
      }
    });
    return wsum ? sum / wsum : 0;
  });
  const peak = Math.max(...smooth, 1e-9);
  const n = smooth.length;
  const pts = [[0, H2], ...smooth.map((v, i) => [(i + 0.5) / n * W2, H2 - v / peak * H2 * 0.9]), [W2, H2]];
  let path = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, Math.min(H2, p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, Math.min(H2, p2[1] - (p3[1] - p1[1]) / 6)];
    path += ` C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)}, ${c2[0].toFixed(1)} ${c2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  const youX = Math.max(0, Math.min(1, d.points / d.max));
  const fx = youX * n - 0.5;
  const lo = Math.max(0, Math.min(n - 1, Math.floor(fx)));
  const hi = Math.min(n - 1, lo + 1);
  const t = Math.max(0, Math.min(1, fx - lo));
  const youY = (smooth[lo] * (1 - t) + smooth[hi] * t) / peak * 0.9;
  const NS = "http://www.w3.org/2000/svg";
  const svg2 = document.createElementNS(NS, "svg");
  svg2.setAttribute("class", "hist__svg");
  svg2.setAttribute("viewBox", `0 0 ${W2} ${H2}`);
  svg2.setAttribute("preserveAspectRatio", "none");
  svg2.setAttribute("aria-hidden", "true");
  svg2.innerHTML = `
    <defs>
      <linearGradient id="hist-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--hist-fill)" stop-opacity="0.55"/>
        <stop offset="1" stop-color="var(--hist-fill)" stop-opacity="0.04"/>
      </linearGradient>
      <clipPath id="hist-below"><rect x="0" y="0" width="${(youX * W2).toFixed(1)}" height="${H2}"/></clipPath>
    </defs>
    <path class="hist__area" d="${path} Z" fill="url(#hist-fill)"/>
    <path class="hist__area hist__area--below" d="${path} Z" clip-path="url(#hist-below)"/>
    <path class="hist__line" d="${path}" fill="none" vector-effect="non-scaling-stroke"/>
    <line class="hist__base" x1="0" y1="${H2 - 0.5}" x2="${W2}" y2="${H2 - 0.5}" vector-effect="non-scaling-stroke"/>`;
  const marker = h(
    "span",
    { class: "hist__marker", style: `--x: ${(youX * 100).toFixed(2)}%; --y: ${(youY * 100).toFixed(2)}%` },
    h("span", { class: "hist__you" }, "You")
  );
  const plot = h("div", { class: "hist__plot", role: "img", "aria-label": `Higher than ${d.percentile}% of today\u2019s climbers.` });
  plot.append(svg2, marker);
  const max = elevationFt(d.max, d.max);
  const tick = (ft2) => `${(ft2 / 1e3).toLocaleString("en-US")}k ft`;
  el.hidden = false;
  el.replaceChildren(
    plot,
    h(
      "div",
      { class: "hist__axis", "aria-hidden": "true" },
      ...[0, 1e3, 2e3, 3e3, 4e3].map((ft2) => h("span", { style: `--at: ${(ft2 / max * 100).toFixed(2)}%` }, ft2 ? tick(ft2) : "0")),
      h("span", { class: "hist__axis-end" }, `${max.toLocaleString("en-US")} ft`)
    ),
    h("p", { class: "hist__caption" }, `Higher than ${d.percentile}% of today\u2019s climbers`)
  );
}
function answerBankBody(bank, mine) {
  const yours = mine?.outcome.kind === "accepted" ? mine.outcome.canonical : null;
  const filter = h("input", { class: "bank__filter", type: "search", placeholder: `Search ${bank.total.toLocaleString("en-US")} answers`, "aria-label": "Search answers" });
  const sections = bank.tiers.slice().reverse().map((t) => {
    const items = t.answers.map((a) => h("li", { class: a === yours ? "bank__mine" : "" }, a));
    const hiddenCount = t.count - t.answers.length;
    return h(
      "section",
      { class: "bank__tier", style: `--chip: var(--tier-${t.tier})` },
      h("h3", {}, h("span", { class: "tier-chip", "data-tier": t.tier, style: `--chip: var(--tier-${t.tier})` }, TIERS[t.tier].label), ` ${t.count} answer${t.count === 1 ? "" : "s"} \xB7 +${TIERS[t.tier].points} each`),
      h("ul", { class: "bank__list" }, ...items),
      hiddenCount ? h("p", { class: "bank__hidden" }, `${hiddenCount} more not listed (valid, but kept out of reveals).`) : null
    );
  });
  filter.addEventListener("input", () => {
    const q = filter.value.trim().toLowerCase();
    for (const li of [...filter.parentElement?.querySelectorAll(".bank__list li") ?? []]) li.hidden = !!q && !li.textContent.toLowerCase().includes(q);
  });
  return h(
    "div",
    { class: "bank" },
    h("p", { class: "bank__summary" }, `${bank.total.toLocaleString("en-US")} accepted answers. Rarer tiers first.`, yours ? h("span", {}, " Yours is highlighted.") : null),
    filter,
    ...sections
  );
}

// web/src/screens/trailhead.ts
var TITLE_LEAVE_MS = 900;
function trailheadScreen(props) {
  const start = h("button", { class: "btn btn--cta", type: "button" });
  start.addEventListener("click", props.onStart);
  const tab = (label, fn) => {
    const b = h("button", { class: "btn btn--plank", type: "button" }, label);
    b.addEventListener("click", fn);
    return b;
  };
  const error = h("p", { class: "trailhead__error", role: "alert" });
  const countdown = h("b", {}, "--:--:--");
  const sync = () => {
    const st = props.status();
    start.disabled = st.busy;
    start.replaceChildren(
      st.busy ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : "Start today\u2019s climb",
      st.busy ? "" : h("kbd", { "aria-hidden": "true" }, "Enter")
    );
    if (st.busy) start.setAttribute("aria-label", "Starting");
    else start.removeAttribute("aria-label");
    error.textContent = st.error ? `${st.error} Press start to try again.` : "";
  };
  sync();
  const ladder = h(
    "ol",
    { class: "mini-ladder", "aria-label": "Answer tiers, from common to rare" },
    ...TIER_IDS.map((t) => h("li", { style: `--chip: var(--tier-${t})` }, h("span", { class: "mini-ladder__label" }, TIERS[t].label), h("span", { class: "mini-ladder__pts" }, `+${TIERS[t].points}`)))
  );
  const sign = h(
    "div",
    { class: "title-sign wood" },
    h("h1", { class: "wordmark", id: "trailhead-title" }, "Dartillion"),
    h("p", { class: "title-sign__sub" }, "Moosilauke summit, 4,802 ft")
  );
  const days = Math.max(1, props.streak);
  const el = h(
    "section",
    { class: "screen screen--trailhead", "aria-labelledby": "trailhead-title", "data-leave-ms": String(TITLE_LEAVE_MS) },
    sign,
    h(
      "div",
      { class: "title-body" },
      props.challengeLine ? h("p", { class: "trailhead__challenge" }, props.challengeLine) : null,
      h("p", { class: "title-tagline" }, `${props.promptCount} Dartmouth prompts. ${props.answerSeconds} seconds each. Rarer answers climb higher.`),
      props.firstVisit ? ladder : null,
      start,
      error,
      h("div", { class: "title-tabs" }, tab("How to play", props.onHowTo), tab("Your stats", props.onStats)),
      h(
        "p",
        { class: "title-plank wood" },
        h("span", {}, "Climb ", h("b", {}, String(props.climbNumber))),
        h("span", {}, "Streak ", h("b", {}, `${days} ${days === 1 ? "day" : "days"}`)),
        h("span", {}, "New climb in ", countdown)
      ),
      h("p", { class: "trailhead__meta" }, "A new climb every midnight, Hanover time.", props.relaxed ? " Relaxed timer is on." : ""),
      props.persistent ? null : h("p", { class: "trailhead__warn" }, "This browser isn\u2019t saving data, so your streak won\u2019t survive a reload.")
    )
  );
  let lastSecond = -1;
  const frame = (now) => {
    const s = Math.floor((props.nextResetAt - Date.now()) / 1e3);
    if (s === lastSecond) return;
    lastSecond = s;
    countdown.textContent = fmtCountdown(Math.max(0, s) * 1e3);
  };
  const destroy = () => {
    const mark = document.querySelector(".topbar__mark");
    if (!mark || prefersReducedMotion()) return;
    const a = sign.getBoundingClientRect();
    const b = mark.getBoundingClientRect();
    if (!a.width || !b.width) return;
    sign.style.transformOrigin = "0 0";
    sign.style.transition = `transform ${TITLE_LEAVE_MS}ms cubic-bezier(.65, 0, .25, 1), opacity 200ms ${TITLE_LEAVE_MS - 200}ms`;
    sign.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width})`;
    sign.style.opacity = "0";
  };
  return { key: "trailhead", el, focusTarget: () => start, refresh: sync, frame, destroy };
}

// web/src/ui/toast.ts
var timer;
function toast(message, ms = 2200) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.dataset.show = "true";
  clearTimeout(timer);
  timer = setTimeout(() => el.dataset.show = "false", ms);
}

// web/src/app.ts
var App = class {
  constructor(d) {
    this.d = d;
    __publicField(this, "today", null);
    __publicField(this, "climb", null);
    /** A finished climb being shown (just now, or earlier today). */
    __publicField(this, "record", null);
    __publicField(this, "extrasPending", /* @__PURE__ */ new Set());
    __publicField(this, "revealLoading", false);
    __publicField(this, "revealError", null);
    __publicField(this, "screen", null);
    __publicField(this, "raf", 0);
    __publicField(this, "lastLowSecond", -1);
    __publicField(this, "now");
    this.now = d.now ?? Date.now;
    this.applyMotion(d.store.data.settings);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.climb?.tick();
    });
    setInterval(() => this.climb?.tick(), 250);
  }
  async boot() {
    this.show(loadingScreen());
    this.climb = null;
    this.record = null;
    try {
      this.today = await this.d.api.today(this.d.previewDate ?? void 0);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === "no_climb") {
        this.show(errorScreen("No climb yet", err.message, { label: "Check again", run: () => void this.boot() }));
      } else {
        this.show(errorScreen("Today\u2019s climb didn\u2019t load", err?.message ?? "Check your connection and try again.", { label: "Try again", run: () => void this.boot() }));
      }
      return;
    }
    const today = this.today;
    const done = this.d.store.data.records[today.dateKey];
    if (done) {
      this.record = done;
      this.updateMeta(done.elevationFt);
      this.d.effects.setElevation(done.elevationFt, false);
      this.d.effects.setMood("summit");
      this.render();
      if (!done.reveals) void this.loadStoredReveal(done);
      this.startLoop();
      return;
    }
    const progress = this.d.store.data.progress;
    const started = (p) => p.saved.results.length > 0 || p.saved.inFlight !== null || p.tokens.some(Boolean);
    const resumeFrom = progress && progress.dateKey === today.dateKey && started(progress) ? progress : null;
    this.climb = this.createClimb(today, resumeFrom?.relaxed ?? this.d.store.data.settings.relaxed, resumeFrom);
    this.d.effects.setElevation(this.climb.summary.elevationFt, false);
    this.updateMeta(this.climb.summary.elevationFt);
    await this.climb.settle();
    this.render();
    this.startLoop();
    if (!this.d.store.data.settings.seenHowTo && this.climb.phase === "trailhead") {
      this.d.store.update((s) => s.settings.seenHowTo = true);
    }
  }
  createClimb(today, relaxed, resumeFrom) {
    return new Climb(
      {
        api: this.d.api,
        now: this.now,
        persist: (p) => this.d.store.update((s) => s.progress = p),
        saveRecord: (r2) => this.d.store.update((s) => s.records[r2.dateKey] = r2),
        emit: (e) => this.onClimbEvent(e)
      },
      { today, deviceId: this.d.store.data.deviceId, relaxed, resumeFrom }
    );
  }
  onClimbEvent(e) {
    const fx = this.d.effects;
    switch (e.type) {
      case "accepted":
        if (e.result.outcome.kind === "accepted") fx.accepted(e.result.outcome.tier, this.climb.summary.elevationFt);
        this.updateMeta(this.climb.summary.elevationFt);
        this.announce(e.result.outcome.kind === "accepted" ? `${e.result.outcome.canonical}. ${this.tierLabel(e.result.outcome.tier)}, plus ${e.result.outcome.points}.` : "");
        break;
      case "miss":
      case "ambiguous":
        fx.miss();
        break;
      case "timeout":
        fx.timeout();
        this.announce("Out of time.");
        break;
      case "summit":
        this.record = e.record;
        fx.summit(e.record.rankId, e.record.elevationFt);
        break;
      case "revealed":
        this.record = e.record;
        break;
      case "error":
      case "change":
        break;
    }
    this.render();
  }
  streak() {
    return this.today ? computeStats(this.d.store.data.records, this.today.dateKey).currentStreak : 0;
  }
  /** A friend's challenge, only when it's for today's climb. */
  todaysChallenge() {
    const c = this.d.challenge;
    return c && this.today && c.climbNumber === this.today.climbNumber ? c : null;
  }
  updateMeta(ft2) {
    const n = this.today?.climbNumber;
    this.d.topbar.setMeta(n ? ft2 > 0 ? `#${n} \xB7 ${ft2.toLocaleString("en-US")} ft` : `Climb #${n}` : "");
  }
  tierLabel(tier) {
    return tier.replace("_", " ");
  }
  announce(text) {
    const live = document.getElementById("live");
    if (live) live.textContent = text;
  }
  render() {
    const today = this.today;
    if (!today) return;
    const climb = this.climb;
    const phase = this.record ? "summit" : climb?.phase ?? "trailhead";
    this.d.root.dataset.phase = phase;
    document.documentElement.dataset.phase = phase;
    this.d.effects.setCamera(phase === "trailhead" ? "title" : "follow");
    const challenge = this.todaysChallenge();
    this.d.effects.setGhost(challenge && phase !== "summit" ? challenge.ft : null);
    const results = (this.record?.results ?? climb?.results ?? []).map((r2) => r2.outcome.kind === "accepted" ? r2.outcome.tier : "timeout");
    const playing = phase === "read_in" || phase === "answering" || phase === "stamp";
    this.d.topbar.setProgress(results, playing && climb ? climb.index : null, today.prompts.length);
    this.d.effects.setMood(phase === "answering" || phase === "read_in" ? "focus" : phase === "stamp" ? "stamp" : phase === "summit" ? "summit" : "idle");
    this.d.altimeter?.set(climb && !this.record ? climb.summary.elevationFt : this.record?.elevationFt ?? 0, phase === "stamp");
    const key = this.record ? `summit:${this.record.dateKey}` : climb.phase === "trailhead" ? "trailhead" : climb.phase === "stamp" ? `stamp:${climb.index}` : `prompt:${climb.index}`;
    if (this.screen?.key === key) {
      this.screen.refresh?.();
      return;
    }
    this.show(this.buildScreen(key));
  }
  buildScreen(key) {
    const today = this.today;
    const climb = this.climb;
    if (this.record) {
      const record = this.record;
      return summitScreen({
        record,
        nextResetAt: Date.parse(today.nextResetAt),
        canNativeShare: canNativeShare(),
        revealState: () => {
          const r2 = this.record;
          if (climb && climb.record) return { loading: climb.busy === "revealing", error: climb.error, reveals: r2?.reveals ?? null };
          return { loading: this.revealLoading, error: this.revealError, reveals: r2?.reveals ?? null };
        },
        onRetryReveal: () => climb?.record ? void climb.retryReveal() : void this.loadStoredReveal(record),
        extras: () => {
          const x = revealExtras.get(record.dateKey);
          if (!x && record.reveals && record.tokens.every(Boolean) && !this.extrasPending.has(record.dateKey)) {
            this.extrasPending.add(record.dateKey);
            void requestReveal(this.d.api, record).then(() => this.screen?.refresh?.(), () => void 0);
          }
          return x ?? null;
        },
        onAnswers: (i) => {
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
        challengeLine: this.todaysChallenge() ? compareToChallenge(record.elevationFt, this.todaysChallenge().ft) : null
      });
    }
    if (key === "trailhead") {
      return trailheadScreen({
        climbNumber: today.climbNumber,
        promptCount: today.prompts.length,
        answerSeconds: Math.round(climb.answerMs / 1e3),
        firstVisit: !this.d.store.data.settings.seenHowTo,
        relaxed: climb.relaxed,
        persistent: this.d.store.persistent,
        status: () => ({ busy: climb.busy === "starting", error: climb.error }),
        onStart: () => {
          this.d.effects.tap();
          void climb.begin();
        },
        onHowTo: () => this.openHowTo(),
        onStats: () => this.openStats(),
        streak: this.streak(),
        nextResetAt: Date.parse(today.nextResetAt),
        challengeLine: this.todaysChallenge() ? `A friend reached ${this.todaysChallenge().ft.toLocaleString("en-US")} ft on today\u2019s climb. Can you climb higher?` : null
      });
    }
    if (key.startsWith("stamp:")) {
      return stampScreen(climb, {
        autoAdvance: !prefersReducedMotion(),
        onNext: () => void climb.next(),
        fx: this.d.effects
      });
    }
    this.lastLowSecond = -1;
    return promptScreen(climb, (input) => {
      this.d.effects.tap();
      void climb.submit(input);
    }, this.d.effects);
  }
  show(screen) {
    this.screen?.destroy?.();
    this.screen = screen;
    const stage = this.d.stage;
    stage.dataset.screen = screen.key.split(":")[0];
    screen.el.classList.add("screen--enter");
    const old = [...stage.children].filter((c) => !c.classList.contains("screen--leave"));
    for (const o of old) {
      if (prefersReducedMotion() || !o.classList.contains("screen")) {
        o.remove();
        continue;
      }
      o.classList.add("screen--leave");
      o.setAttribute("aria-hidden", "true");
      o.inert = true;
      for (const n of o.querySelectorAll("[id]")) n.removeAttribute("id");
      for (const n of o.querySelectorAll("[data-phase]")) n.dataset.phase = "leaving";
      setTimeout(() => o.remove(), Number(o.dataset.leaveMs ?? 260));
    }
    stage.prepend(screen.el);
    const target = screen.focusTarget?.();
    if (target && !this.d.sheet.isOpen) requestAnimationFrame(() => target.focus({ preventScroll: true }));
    if (screen.key.startsWith("summit")) window.scrollTo({ top: 0 });
  }
  startLoop() {
    cancelAnimationFrame(this.raf);
    const loop = () => {
      const now = this.now();
      const climb = this.climb;
      climb?.tick();
      if (climb?.phase === "answering") {
        const s = Math.ceil(climb.timeLeft(now) / 1e3);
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
  async loadStoredReveal(record) {
    this.revealLoading = true;
    this.revealError = null;
    this.render();
    try {
      const reveals = await requestReveal(this.d.api, record);
      const updated = { ...record, reveals };
      this.d.store.update((s) => s.records[record.dateKey] = updated);
      this.record = updated;
    } catch (e) {
      this.revealError = e instanceof Error ? e.message : "The reveal didn\u2019t load.";
    } finally {
      this.revealLoading = false;
      this.render();
    }
  }
  async share() {
    if (!this.record) return;
    const outcome = await shareResult(this.record, this.streak());
    if (outcome === "copied") toast("Result copied");
    if (outcome === "failed") toast("Couldn\u2019t copy. Long-press to select instead.");
  }
  async copy() {
    if (!this.record) return;
    toast(await copyText(resultText2(this.record, this.streak())) ? "Result copied" : "Couldn\u2019t copy on this browser");
  }
  async saveImage() {
    if (!this.record) return;
    try {
      const blob = await renderShareImage(this.record);
      const file = new File([blob], `dartillion-${this.record.climbNumber}.png`, { type: "image/png" });
      if (canNativeShare() && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text: resultText2(this.record, this.streak()) });
          return;
        } catch (e) {
          if (e.name === "AbortError") return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5e3);
      toast("Image saved");
    } catch {
      toast("Couldn\u2019t make the image on this browser");
    }
  }
  openHowTo() {
    const t = this.today;
    const seconds = Math.round((t?.config.answerMs ?? 25e3) / 1e3);
    this.d.sheet.open("How to play", howToBody(seconds, t?.prompts.length ?? 5), () => this.refocus());
    this.d.store.update((s) => s.settings.seenHowTo = true);
  }
  openStats() {
    const key = this.today?.dateKey ?? (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    this.d.sheet.open("Your stats", statsBody(this.d.store, key), () => this.refocus());
  }
  openSettings() {
    const climb = this.climb;
    const locked = Boolean(this.record) || Boolean(climb && climb.phase !== "trailhead");
    const body = settingsBody(this.d.store.data.settings, {
      relaxedLocked: locked,
      onChange: (patch) => this.updateSettings(patch)
    });
    this.d.sheet.open("Settings", body, () => this.refocus());
  }
  toggleSound() {
    this.updateSettings({ sound: !this.d.store.data.settings.sound });
  }
  updateSettings(patch) {
    this.d.store.update((s) => Object.assign(s.settings, patch));
    const settings = this.d.store.data.settings;
    this.d.topbar.setSound(settings.sound);
    this.applyMotion(settings);
    if ("relaxed" in patch && this.today && this.climb?.phase === "trailhead" && !this.record) {
      this.climb = this.createClimb(this.today, settings.relaxed, null);
      this.screen = null;
      void this.climb.settle();
      this.render();
    }
  }
  applyMotion(settings) {
    document.documentElement.classList.toggle("reduce-motion", settings.motion === "reduce");
  }
  refocus() {
    this.screen?.focusTarget?.()?.focus({ preventScroll: true });
  }
};

// web/src/altimeter.ts
var CLIMB_MS2 = 1700;
var ease = (f) => f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
function createAltimeter(root) {
  const top = GAME_CONFIG.summitFt;
  const pct = (ft2) => `${Math.min(ft2, top) / top * 100}%`;
  const readout = h("b", { class: "alt__readout" }, "0 ft");
  const marker = h("span", { class: "alt__marker" }, h("i"), readout);
  const rail = h(
    "div",
    { class: "alt__rail" },
    ...[1e3, 2e3, 3e3, 4e3].map((ft2) => h("span", { class: "alt__tick", style: `bottom: ${pct(ft2)}` }, `${ft2 / 1e3}k`)),
    h("span", { class: "alt__tick alt__tick--summit", style: "bottom: 100%" }, "Summit"),
    marker
  );
  root.replaceChildren(rail);
  root.setAttribute("aria-hidden", "true");
  let shown = 0;
  let raf = 0;
  const render = (ft2) => {
    marker.style.bottom = pct(ft2);
    readout.textContent = `${Math.round(Math.min(ft2, top)).toLocaleString("en-US")} ft`;
  };
  render(0);
  return {
    set(ft2, animate) {
      cancelAnimationFrame(raf);
      const from = shown;
      shown = Math.min(ft2, top);
      if (!animate || shown <= from) return render(shown);
      const start = performance.now();
      const step = (now) => {
        const f = Math.min(1, (now - start) / CLIMB_MS2);
        render(from + (shown - from) * ease(f));
        if (f < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
  };
}

// web/src/audio.ts
var TIER_NOTES = {
  prospie: [392],
  tour_guide: [392, 330],
  trippee: [440, 587],
  uga: [523, 659, 784],
  croo: [587, 740, 880, 1175],
  lone_pine: [784, 988, 1175, 1568]
};
var Sound = class {
  constructor(enabled) {
    this.enabled = enabled;
    __publicField(this, "ctx", null);
    __publicField(this, "master", null);
    const unlock = () => {
      this.ensure();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
  }
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return this.ctx;
    }
    const Ctor = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }
  tone(freq, start, dur, type, vol, slideTo) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    gain.gain.setValueAtTime(1e-4, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + 8e-3);
    gain.gain.exponentialRampToValueAtTime(1e-4, start + dur);
    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }
  play(fn) {
    if (!this.enabled()) return;
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    fn(ctx.currentTime + 0.01);
  }
  tap() {
    this.play((t) => this.tone(1400, t, 0.03, "square", 0.08));
  }
  accepted(tier) {
    const bell = tier === "lone_pine";
    this.play(
      (t) => TIER_NOTES[tier].forEach((f, i) => {
        this.tone(f, t + i * (bell ? 0.11 : 0.07), bell ? 0.9 : 0.16, bell ? "sine" : "triangle", bell ? 0.5 : 0.4);
        if (bell) this.tone(f * 2, t + i * 0.11, 0.5, "sine", 0.12);
      })
    );
  }
  miss() {
    this.play((t) => {
      const ctx = this.ctx;
      const len = Math.floor(ctx.sampleRate * 0.14);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 500;
      const gain = ctx.createGain();
      gain.gain.value = 0.55;
      src.connect(filter).connect(gain).connect(this.master);
      src.start(t);
    });
  }
  /** A short filtered noise burst: wood knocks, footsteps, stamps. */
  knock(t, dur, freq, vol, type = "bandpass") {
    const ctx = this.ctx;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
  }
  /** Typing into the sign: a soft wood tap. */
  key() {
    this.play((t) => this.knock(t, 0.035, 1800 + Math.random() * 600, 0.3));
  }
  /** The prompt sign landing on its ropes. */
  thud() {
    this.play((t) => {
      this.knock(t, 0.08, 220, 0.7, "lowpass");
      this.tone(80, t, 0.1, "sine", 0.35, 50);
    });
  }
  /** Crossing into a new zone of the mountain. */
  zone() {
    this.play((t) => {
      this.tone(660, t, 0.25, "triangle", 0.25);
      this.tone(990, t + 0.09, 0.35, "triangle", 0.2);
    });
  }
  /** Passing a tier threshold on the way up; higher tiers ring higher. */
  guide(index) {
    this.play((t) => this.tone(300 + index * 90, t, 0.05, "triangle", 0.07));
  }
  /** The ink stamp landing on the register tag. */
  stamp() {
    this.play((t) => {
      this.knock(t, 0.09, 260, 0.8, "lowpass");
      this.tone(90, t, 0.12, "sine", 0.4, 50);
    });
  }
  tick(secondsLeft) {
    this.play((t) => this.tone(secondsLeft <= 2 ? 1320 : 990, t, 0.04, "square", 0.06));
  }
  timeout() {
    this.play((t) => this.tone(330, t, 0.45, "square", 0.12, 140));
  }
  fanfare(big) {
    const notes = big ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    this.play((t) => notes.forEach((f, i) => this.tone(f, t + i * 0.1, 0.3, "triangle", 0.35)));
  }
};

// web/src/effects.ts
function createEffects(scene2, sound2) {
  return {
    tap: () => sound2.tap(),
    key: () => sound2.key(),
    thud: () => sound2.thud(),
    zone: () => sound2.zone(),
    guide: (i) => sound2.guide(i),
    stamp: () => sound2.stamp(),
    accepted(tier, ft2) {
      sound2.accepted(tier);
      scene2?.setElevation(ft2, true);
      if (tier === "lone_pine") scene2?.lonePine();
    },
    miss() {
      sound2.miss();
      scene2?.puff();
    },
    timeout() {
      sound2.timeout();
      scene2?.sit();
    },
    lowTime: (s) => sound2.tick(s),
    summit(rankId, ft2) {
      scene2?.setElevation(ft2, false);
      scene2?.summit(rankId);
      sound2.fanfare(rankId === "summit" || rankId === "summit_push");
    },
    setElevation: (ft2, animate) => scene2?.setElevation(ft2, animate),
    setMood: (m) => scene2?.setMood(m),
    setCamera: (mode, pan) => scene2?.setCamera(mode, pan),
    setGuides: (g) => scene2?.setGuides(g),
    setGhost: (ft2) => scene2?.setGhost(ft2),
    onFrame: (fn) => scene2?.onFrame(fn) ?? (() => void 0)
  };
}

// web/src/ui/icons.ts
var wrap = (rects) => `<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false" fill="currentColor">${rects}</svg>`;
var r = (x, y, w = 1, h2 = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h2}"/>`;
var ICONS2 = {
  help: wrap(r(4, 1, 4) + r(3, 2) + r(8, 2) + r(8, 3) + r(7, 4) + r(6, 5) + r(5, 6, 2) + r(5, 9, 2, 2)),
  stats: wrap(r(1, 7, 2, 4) + r(5, 4, 2, 7) + r(9, 1, 2, 10)),
  soundOn: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4, 1, 4) + r(9, 2, 1, 1) + r(10, 3, 1, 6) + r(9, 9, 1, 1)),
  soundOff: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4) + r(8, 5) + r(9, 6) + r(10, 7) + r(10, 4) + r(9, 5) + r(8, 6) + r(7, 7)),
  settings: wrap(r(5, 0, 2, 2) + r(5, 10, 2, 2) + r(0, 5, 2, 2) + r(10, 5, 2, 2) + r(3, 2, 6, 1) + r(2, 3, 1, 6) + r(9, 3, 1, 6) + r(3, 9, 6, 1) + r(5, 5, 2, 2)),
  close: wrap(r(2, 2) + r(3, 3) + r(4, 4) + r(5, 5, 2, 2) + r(7, 7) + r(8, 8) + r(9, 9) + r(9, 2) + r(8, 3) + r(7, 4) + r(4, 7) + r(3, 8) + r(2, 9))
};

// web/src/shell.ts
function renderTopbar(el, handlers) {
  const meta = h("span", { class: "topbar__meta" });
  const blazes = h("ol", { class: "blazes", "aria-label": "Prompts" });
  const sound2 = h("button", { class: "icon-btn", type: "button", "aria-label": "Sound", "aria-pressed": "true" });
  sound2.addEventListener("click", handlers.onToggleSound);
  const button = (label, icon, fn) => {
    const b = h("button", { class: "icon-btn", type: "button", "aria-label": label, title: label }, svg(icon));
    b.addEventListener("click", fn);
    return b;
  };
  el.replaceChildren(
    h("div", { class: "topbar__left" }, h("p", { class: "topbar__mark" }, "Dartillion"), meta),
    blazes,
    h(
      "nav",
      { class: "topbar__actions", "aria-label": "Game menu" },
      sound2,
      button("How to play", ICONS2.help, handlers.onHelp),
      button("Your stats", ICONS2.stats, handlers.onStats),
      button("Settings", ICONS2.settings, handlers.onSettings)
    )
  );
  let lastProgress = "";
  return {
    setMeta(text) {
      meta.textContent = text;
    },
    setSound(on) {
      sound2.setAttribute("aria-pressed", String(on));
      sound2.title = on ? "Sound on" : "Sound off";
      sound2.replaceChildren(svg(on ? ICONS2.soundOn : ICONS2.soundOff));
    },
    setProgress(results, current, total) {
      const key = `${results.join(",")}|${current}|${total}`;
      if (key === lastProgress) return;
      lastProgress = key;
      blazes.replaceChildren(
        ...Array.from({ length: total }, (_, i) => {
          const r2 = results[i];
          const label = r2 ? r2 === "timeout" ? "out of time" : TIERS[r2].label : i === current ? "now" : "to come";
          return h("li", {
            class: "blaze",
            "data-state": r2 ? "done" : i === current ? "now" : "todo",
            style: r2 ? `--chip: var(--tier-${r2})` : null,
            "aria-label": `Prompt ${i + 1}, ${label}`
          }, String(i + 1));
        })
      );
    }
  };
}
function trackVisualViewport() {
  const vv = window.visualViewport;
  const update = () => {
    const height = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty("--vvh", `${Math.round(height)}px`);
    document.documentElement.classList.toggle("keyboard-open", height < window.innerHeight * 0.75);
  };
  update();
  vv?.addEventListener("resize", update);
  window.addEventListener("resize", update);
}

// web/src/zone-rail.ts
function createZoneRail(root, fx) {
  const marks = ZONES.map((z) => h("div", { class: "zone-mark" }, h("i", { "aria-hidden": "true" }), h("span", {}, z.name)));
  root.replaceChildren(...marks);
  root.setAttribute("aria-hidden", "true");
  let current = -1;
  return fx.onFrame((view) => {
    const height = window.innerHeight;
    if (view.zone !== current) {
      if (current >= 0 && view.zone > current && !view.phaseTitle) {
        fx.zone();
        const el = marks[view.zone];
        el?.classList.remove("zone-mark--pulse");
        void el?.offsetWidth;
        el?.classList.add("zone-mark--pulse");
      }
      current = view.zone;
    }
    marks.forEach((el, i) => {
      const natural = view.zoneYs[i] ?? -100;
      const here = i === view.zone;
      const y = here ? Math.min(natural, height * 0.86) : natural;
      el.style.transform = `translateY(${Math.round(y)}px)`;
      el.dataset.state = here ? "here" : natural < height * 0.08 || natural > height * 0.92 ? "off" : "dim";
    });
  });
}

// web/src/storage.ts
var STORAGE_KEY = "dartillion:v1";
var MAX_RECORDS = 400;
var DEFAULT_SETTINGS = { sound: true, relaxed: false, motion: "system", seenHowTo: false };
function newDeviceId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "dev-" + Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
}
function fresh() {
  return { version: 1, deviceId: newDeviceId(), settings: { ...DEFAULT_SETTINGS }, records: {}, progress: null };
}
function sanitize(raw) {
  if (!raw || typeof raw !== "object") return null;
  const d = raw;
  if (d.version !== 1 || typeof d.deviceId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(d.deviceId)) return null;
  const records = {};
  if (d.records && typeof d.records === "object") {
    for (const [k, r2] of Object.entries(d.records)) {
      if (r2 && typeof r2 === "object" && Array.isArray(r2.results) && typeof r2.total === "number") records[k] = r2;
    }
  }
  const p = d.progress;
  const progress = p && typeof p === "object" && typeof p.dateKey === "string" && Array.isArray(p.promptIds) && p.saved && Array.isArray(p.saved.results) ? p : null;
  return {
    version: 1,
    deviceId: d.deviceId,
    settings: { ...DEFAULT_SETTINGS, ...d.settings ?? {} },
    records,
    progress
  };
}
function createStore(backend) {
  let persistent = backend !== null;
  let data = fresh();
  if (backend) {
    try {
      const raw = backend.getItem(STORAGE_KEY);
      if (raw) data = sanitize(JSON.parse(raw)) ?? fresh();
    } catch {
      data = fresh();
    }
  }
  const write = () => {
    if (!backend || !persistent) return;
    const keys = Object.keys(data.records).sort();
    if (keys.length > MAX_RECORDS) for (const k of keys.slice(0, keys.length - MAX_RECORDS)) delete data.records[k];
    try {
      backend.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      persistent = false;
    }
  };
  write();
  return {
    get data() {
      return data;
    },
    get persistent() {
      return persistent;
    },
    update(fn) {
      fn(data);
      write();
    }
  };
}
function browserBackend() {
  try {
    const s = window.localStorage;
    const probe = "__dartillion_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

// web/src/ui/sheet.ts
function createSheet(dialog) {
  let onClose;
  dialog.classList.add("sheet");
  dialog.addEventListener("close", () => {
    const cb = onClose;
    onClose = void 0;
    cb?.();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  return {
    open(title, body, cb) {
      clear(dialog);
      const titleId = "sheet-title";
      dialog.setAttribute("aria-labelledby", titleId);
      const close = h("button", { class: "icon-btn sheet__close", type: "button", "aria-label": "Close" }, svg(ICONS2.close));
      close.addEventListener("click", () => dialog.close());
      dialog.append(
        h("div", { class: "frame" }, close, h("div", { class: "sheet__body" }, h("h2", { class: "sheet__title", id: titleId }, title), body))
      );
      onClose = cb;
      if (!dialog.open) dialog.showModal();
      close.focus();
    },
    close() {
      if (dialog.open) dialog.close();
    },
    get isOpen() {
      return dialog.open;
    }
  };
}

// web/src/main.ts
trackVisualViewport();
var store = createStore(browserBackend());
var sheet = createSheet(document.getElementById("sheet"));
var app = null;
var topbar = renderTopbar(document.getElementById("topbar"), {
  onHelp: () => app?.openHowTo(),
  onStats: () => app?.openStats(),
  onSettings: () => app?.openSettings(),
  onToggleSound: () => app?.toggleSound()
});
topbar.setSound(store.data.settings.sound);
var scene = null;
try {
  scene = new Scene(document.getElementById("scene"), prefersReducedMotion);
} catch {
  scene = null;
}
var sound = new Sound(() => store.data.settings.sound);
var effects = createEffects(scene, sound);
createZoneRail(document.getElementById("zones"), effects);
app = new App({
  api: httpApi,
  store,
  stage: document.getElementById("stage"),
  root: document.getElementById("app"),
  sheet,
  topbar,
  effects,
  altimeter: createAltimeter(document.getElementById("altimeter")),
  previewDate: new URLSearchParams(location.search).get("date"),
  challenge: parseChallenge(location.search)
});
void app.boot();
//# sourceMappingURL=app.js.map
