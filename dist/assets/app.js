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
    id: "prospie",
    label: "Prospie",
    points: 10,
    glyph: "\u2581",
    blurb: "Straight off the brochure. The first answer anyone gives.",
    stamp: "Solid footing."
  },
  tour_guide: {
    id: "tour_guide",
    label: "Tour Guide",
    points: 15,
    glyph: "\u2582",
    blurb: "The \u201Cfun fact\u201D every tour group hears. Feels clever; everyone says it.",
    stamp: "Every tour group hears that one."
  },
  trippee: {
    id: "trippee",
    label: "Trippee",
    points: 30,
    glyph: "\u2583",
    blurb: "A first-year a few weeks in. Past the obvious, still common.",
    stamp: "Now you\u2019re on the trail."
  },
  uga: {
    id: "uga",
    label: "UGA",
    points: 60,
    glyph: "\u2585",
    blurb: "Your floor\u2019s Undergraduate Advisor. Knows where everything is.",
    stamp: "UGA-level. Respect."
  },
  croo: {
    id: "croo",
    label: "Croo",
    points: 85,
    glyph: "\u2587",
    blurb: "The upperclass insiders who run Trips. True deep cuts.",
    stamp: "Croo-level. Almost nobody knows that."
  },
  lone_pine: {
    id: "lone_pine",
    label: "Lone Pine",
    points: 100,
    glyph: "\u2588",
    blurb: "The one answer per prompt we hoped someone would find.",
    stamp: "The Lone Pine. Nobody else is up here."
  }
});
var TIMEOUT_GLYPH = "\xB7";
var TIMEOUT_MESSAGE = "The trail\u2019s still there tomorrow.";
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

// web/src/scene/sprites.ts
var PALETTE = {
  b: "#7a5634",
  // body
  d: "#4a321d",
  // shadow / legs
  a: "#e6dab8",
  // antlers
  h: "#2e6b4a",
  // knit hat
  p: "#d9a93e",
  // hat pom
  e: "#0e2419",
  // eye
  n: "#c08b5c",
  // snout
  l: "#f2c14e",
  // lantern
  f: "#c8553d"
  // flair scarf
};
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
var LEGS_A = [".d..d...d..d....", ".d..d...d..d....", ".d..d...d..d...."];
var LEGS_B = ["..d..d...d.d....", ".d...d..d...d...", ".d....d.d...d..."];
var SIT = ["dbbbbbbbbbd.....", "dd.......dd.....", "................"];
var MOOSE_FRAMES = {
  stand: [...MOOSE_TOP, ...LEGS_A],
  step: [...MOOSE_TOP, ...LEGS_B],
  sit: ["................", ...MOOSE_TOP.slice(0, 11), ...SIT].slice(0, 15)
};
var PINE = [
  "..g..",
  ".ggg.",
  "..g..",
  ".ggg.",
  "ggggg",
  "..t.."
];
var LODJ = [
  "....rr....",
  "..rrrrrr..",
  ".rrrrrrrr.",
  "rrrrrrrrrr",
  ".wwwwwwww.",
  ".wwyywwyw.",
  ".wwyywwww.",
  ".wwwwwwww."
];
var LODJ_PALETTE = { r: "#3a2a1c", w: "#5c4128", y: "#f2c14e" };
function drawSprite(ctx, sprite, x, y, palette, flip = false) {
  const w = sprite[0].length;
  for (let row = 0; row < sprite.length; row++) {
    const line = sprite[row];
    for (let col = 0; col < w; col++) {
      const ch = line[col];
      if (ch === ".") continue;
      const color = palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x + (flip ? w - 1 - col : col), y + row, 1, 1);
    }
  }
}

// web/src/scene/terrain.ts
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) % 1e4 / 1e4;
  };
}
function layoutFor(w, h2) {
  const portrait = h2 > w * 1.1;
  const cx = Math.round(w * 0.5);
  const summitY = Math.round(h2 * (portrait ? 0.5 : 0.5));
  const baseY = h2 - 2;
  const rise = baseY - summitY;
  const halfBase = Math.max(rise * 1.15, Math.min(w * 0.62, rise * 2.2));
  const r2 = rng(4802);
  const top = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const d = Math.abs(x - cx) / halfBase;
    const shoulder = x < cx ? Math.max(0, 0.08 - Math.abs(d - 0.42) * 0.5) * rise : 0;
    let y = summitY + Math.pow(d, 0.92) * rise - shoulder;
    y += Math.floor(r2() * 2);
    top[x] = Math.round(Math.min(baseY, y) / 2) * 2;
  }
  top[cx] = summitY;
  const halfWidthAt = (y) => {
    const frac = (y - summitY) / rise;
    return Math.max(2, frac * halfBase * 0.5);
  };
  const turns = Math.max(4, Math.min(7, Math.round(rise / 18)));
  const trail = [];
  const startY = baseY - 6;
  for (let k = 0; k < turns; k++) {
    const y = Math.round(startY - k * (startY - summitY - 6) / turns);
    const side = k % 2 === 0 ? -1 : 1;
    trail.push([Math.round(cx + side * halfWidthAt(y) * 0.75), y]);
  }
  trail.push([cx, summitY + 1]);
  const lengths = [0];
  for (let i = 1; i < trail.length; i++) {
    const [x0, y0] = trail[i - 1];
    const [x1, y1] = trail[i];
    lengths.push(lengths[i - 1] + Math.hypot(x1 - x0, y1 - y0));
  }
  return {
    w,
    h: h2,
    cx,
    summitY,
    baseY,
    halfBase,
    top,
    trail,
    lengths,
    total: lengths[lengths.length - 1],
    snowLine: summitY + rise * 0.22,
    treeLine: summitY + rise * 0.48
  };
}
function trailPoint(l, t) {
  const target = Math.min(1, Math.max(0, t)) * l.total;
  for (let i = 1; i < l.trail.length; i++) {
    if (l.lengths[i] >= target || i === l.trail.length - 1) {
      const [x0, y0] = l.trail[i - 1];
      const [x1, y1] = l.trail[i];
      const seg = l.lengths[i] - l.lengths[i - 1] || 1;
      const f = Math.min(1, (target - l.lengths[i - 1]) / seg);
      return { x: Math.round(x0 + (x1 - x0) * f), y: Math.round(y0 + (y1 - y0) * f), dir: x1 >= x0 ? 1 : -1 };
    }
  }
  return { x: l.cx, y: l.summitY, dir: 1 };
}
var SKY = ["#040d08", "#06120b", "#08170f", "#0b1e14", "#0e2419"];
var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function dither(x, y, mix) {
  return mix * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5;
}
function hexToRgb(h2) {
  const n = parseInt(h2.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function paintBackdrop(ctx, l) {
  const { w, h: h2 } = l;
  const skyH = Math.max(1, l.summitY + (l.baseY - l.summitY) * 0.5);
  for (let y = 0; y < h2; y++) {
    const f = Math.min(1, y / skyH) * (SKY.length - 1);
    const i = Math.min(SKY.length - 2, Math.floor(f));
    const mix = f - i;
    for (let x = 0; x < w; x++) {
      ctx.fillStyle = dither(x, y, mix) ? SKY[i + 1] : SKY[i];
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const mx = Math.round(w * 0.2);
  const my = Math.round(h2 * 0.13);
  for (let y = -16; y <= 16; y++) {
    for (let x = -16; x <= 16; x++) {
      const d = Math.sqrt(x * x + y * y);
      if (d > 5.2 && d < 16 && dither(mx + x, my + y, 0.42 * (1 - (d - 5) / 11))) {
        ctx.fillStyle = d < 9 ? "rgba(230, 218, 184, 0.22)" : "rgba(230, 218, 184, 0.12)";
        ctx.fillRect(mx + x, my + y, 1, 1);
      }
    }
  }
  ctx.fillStyle = "#efe5c6";
  for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26) ctx.fillRect(mx + x, my + y, 1, 1);
  ctx.fillStyle = "#d6c79f";
  for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y <= 26 && x + y > 3) ctx.fillRect(mx + x, my + y, 1, 1);
  ctx.fillStyle = "#c4b48a";
  ctx.fillRect(mx - 2, my - 1, 2, 2);
  ctx.fillRect(mx + 2, my + 2, 1, 1);
  ctx.fillRect(mx - 1, my + 3, 1, 1);
  const r2 = rng(1769);
  const ridge = (base, amp, fill, rim, freq, snow) => {
    const phase = r2() * 6;
    for (let x = 0; x < w; x++) {
      const y = Math.round(base + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.7 + phase) * amp * 0.45);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, 1, h2 - y);
      ctx.fillStyle = rim;
      ctx.fillRect(x, y, 1, 1);
      if (y < base - amp * snow) {
        ctx.fillStyle = "rgba(207, 214, 204, 0.55)";
        ctx.fillRect(x, y, 1, Math.max(1, Math.round(base - amp * snow - y)));
      }
    }
  };
  const span = l.baseY - l.summitY;
  ridge(l.summitY + span * 0.22, 7, "#132a2a", "#24423f", 0.035, 0.7);
  ridge(l.summitY + span * 0.4, 6, "#123026", "#24493a", 0.05, 2);
  ridge(l.summitY + span * 0.62, 5, "#0f281c", "#1d4430", 0.07, 2);
  const face = hexToRgb("#1b3f2c");
  const lit = "#1f4730";
  const sr = rng(4802);
  for (let x = 0; x < w; x++) {
    const y = l.top[x];
    const westness = Math.max(0, Math.min(1, (l.cx - x) / (l.w * 0.35)));
    for (let yy = y; yy < h2; yy++) {
      const depth = (yy - y) / Math.max(1, h2 - y);
      const on = dither(x, yy, westness * (1 - depth) * 0.7);
      ctx.fillStyle = on ? lit : `rgb(${face[0]}, ${face[1]}, ${face[2]})`;
      ctx.fillRect(x, yy, 1, 1);
    }
    if (sr() < 0.08) {
      ctx.fillStyle = "#14301f";
      ctx.fillRect(x, y + 3 + Math.floor(sr() * Math.max(1, l.treeLine - y)), 1, 1);
    }
    ctx.fillStyle = x < l.cx ? "#3a6b4c" : "#24513a";
    ctx.fillRect(x, y, 1, 1);
    if (y < l.snowLine) {
      const jag = x * 7 % 5 - 2 + x * 13 % 3;
      const depthSnow = Math.max(1, Math.round(l.snowLine + jag - y));
      for (let k = 0; k < depthSnow; k++) {
        const shade = x < l.cx ? dither(x, y + k, k / depthSnow * 0.6) ? "#e4e3d6" : "#f4eedd" : dither(x, y + k, 0.3 + k / depthSnow / 3) ? "#bcc6bd" : "#cfd6cc";
        ctx.fillStyle = shade;
        ctx.fillRect(x, y + k, 1, 1);
      }
      if (sr() < 0.05) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x, y + 1, 1, 1);
      }
    }
  }
  const tr = rng(1911);
  const count = Math.round(w * 1.1);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(tr() * w);
    const yTop = l.top[x] ?? h2;
    const y = Math.round(Math.max(yTop + 2, l.treeLine) + tr() * (h2 - Math.max(yTop, l.treeLine)));
    if (y < yTop + 2 || y > h2 - 4) continue;
    const far = (y - l.treeLine) / Math.max(1, h2 - l.treeLine) < 0.3;
    drawSprite(ctx, PINE, x - 2, y - 6, { g: far ? "#163a28" : tr() > 0.5 ? "#0f2a1c" : "#123522", t: "#0a1d13" });
    if (x < l.cx + 10) {
      ctx.fillStyle = far ? "#2c5c42" : "#1f4a33";
      ctx.fillRect(x - 1, y - 4, 1, 1);
      ctx.fillRect(x - 2, y - 2, 1, 1);
    }
  }
  const mistY = Math.round(l.baseY - (l.baseY - l.treeLine) * 0.18);
  for (let yy = mistY - 4; yy < mistY + 4; yy++) {
    const m = 1 - Math.abs(yy - mistY) / 4;
    for (let x = 0; x < w; x++) {
      if (dither(x, yy, m * 0.35)) {
        ctx.fillStyle = "rgba(180, 200, 190, 0.18)";
        ctx.fillRect(x, yy, 1, 1);
      }
    }
  }
  paintTown(ctx, l);
  for (let x = -2; x < w; x += 4) {
    drawSprite(ctx, PINE, x, h2 - 6 - x * 3 % 3, { g: "#08170f", t: "#06120b" });
  }
  ctx.fillStyle = "#3f8a5f";
  for (let i = 1; i < l.trail.length; i++) {
    const [x0, y0] = l.trail[i - 1];
    const [x1, y1] = l.trail[i];
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s < steps; s += 2) {
      ctx.fillRect(Math.round(x0 + (x1 - x0) * s / steps), Math.round(y0 + (y1 - y0) * s / steps), 1, 1);
    }
  }
  for (const t of [0.2, 0.36, 0.5, 0.64]) {
    const p = trailPoint(l, t);
    ctx.fillStyle = "#a97c1f";
    ctx.fillRect(p.x + 2, p.y - 3, 1, 3);
    ctx.fillStyle = "#d9a93e";
    ctx.fillRect(p.x + 2, p.y - 4, 2, 1);
  }
  const [lx, ly] = l.trail[0];
  drawSprite(ctx, LODJ, lx - 12, ly - 6, LODJ_PALETTE);
  ctx.fillStyle = "#4a321d";
  ctx.fillRect(l.cx + 2, l.summitY - 6, 1, 6);
  ctx.fillStyle = "#d9a93e";
  ctx.fillRect(l.cx + 3, l.summitY - 6, 4, 2);
}
function starField(l) {
  const r2 = rng(1895);
  const n = Math.round(l.w * l.summitY / 90);
  const stars = [];
  for (let i = 0; i < n; i++) {
    const x = Math.floor(r2() * l.w);
    const y = Math.floor(r2() * l.summitY * 0.95);
    if (y >= (l.top[x] ?? l.h) - 2) continue;
    stars.push({ x, y, twinkle: r2() < 0.25 ? r2() * Math.PI * 2 : -1 });
  }
  return stars;
}
function paintTown(ctx, l) {
  const { w, h: h2 } = l;
  const ground = h2 - 5;
  const start = Math.max(l.trail[0][0] + 14, Math.round(w * 0.58));
  if (w - start < 26) return;
  const px = (x2, y, ww, hh, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x2), Math.round(y), ww, hh);
  };
  let x = start;
  const hallW = Math.min(30, w - x - 14);
  if (hallW >= 16) {
    px(x, ground - 9, hallW, 9, "#bdb6a1");
    px(x, ground - 10, hallW, 1, "#8d8774");
    for (let i = 2; i < hallW - 2; i += 3) px(x + i, ground - 7, 1, 2, i % 6 === 2 ? "#f2c14e" : "#4e4b40");
    for (let i = 2; i < hallW - 2; i += 3) px(x + i, ground - 4, 1, 2, i % 9 === 5 ? "#f2c14e" : "#4e4b40");
    const cx = x + Math.floor(hallW / 2);
    px(cx - 2, ground - 13, 5, 3, "#d8d1bb");
    px(cx - 1, ground - 15, 3, 2, "#d8d1bb");
    px(cx, ground - 17, 1, 2, "#8d8774");
    x += hallW + 3;
  }
  if (w - x >= 9) {
    px(x, ground - 22, 6, 22, "#3a3a33");
    px(x + 1, ground - 26, 4, 4, "#3a3a33");
    px(x + 2, ground - 29, 2, 3, "#3a3a33");
    px(x + 2, ground - 31, 2, 2, "#a97c1f");
    px(x + 2, ground - 19, 2, 2, "#f2c14e");
    for (let yy = ground - 14; yy < ground - 2; yy += 4) px(x + 2, yy, 2, 2, "#f2c14e");
    x += 9;
  }
  for (let lx = start - 4; lx < w - 2; lx += 11) {
    px(lx, ground - 6, 1, 6, "#2a2a24");
    px(lx - 1, ground - 7, 3, 1, "#f2c14e");
    ctx.fillStyle = "rgba(242, 193, 78, 0.12)";
    ctx.fillRect(lx - 3, ground - 9, 7, 7);
  }
  px(start - 6, ground, w - start + 6, 5, "#0b1d14");
}

// web/src/scene/scene.ts
var SUMMIT_FT = 4802;
var CLIMB_MS = 1700;
var ZOOM_MS = 750;
var easeInOut = (f) => f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
var easeOut = (f) => 1 - Math.pow(1 - f, 3);
var Scene = class {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.reducedMotion = reducedMotion;
    __publicField(this, "ctx");
    __publicField(this, "layout");
    __publicField(this, "backdrop");
    __publicField(this, "stars", []);
    __publicField(this, "flakes", []);
    __publicField(this, "particles", []);
    __publicField(this, "pines", []);
    __publicField(this, "fromT", 0);
    __publicField(this, "toT", 0);
    __publicField(this, "climbStart", 0);
    __publicField(this, "sitUntil", 0);
    __publicField(this, "flashUntil", 0);
    __publicField(this, "fireworksUntil", 0);
    __publicField(this, "nextBurst", 0);
    __publicField(this, "mood", "idle");
    __publicField(this, "zoomFrom", 1);
    __publicField(this, "zoomTo", 1);
    __publicField(this, "zoomStart", 0);
    __publicField(this, "shootingAt", 0);
    __publicField(this, "shooting", null);
    __publicField(this, "raf", 0);
    __publicField(this, "dirty", true);
    __publicField(this, "view", { zoom: 1, ox: 0, oy: 0 });
    __publicField(this, "lastPublished", "");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas unavailable");
    this.ctx = ctx;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }
  /** CSS pixels per scene pixel: chunky on phones, still chunky on desktops. */
  pixelSize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return Math.max(3, Math.min(6, Math.round(Math.min(vw, vh * 0.75) / 110)));
  }
  resize() {
    const p = this.pixelSize();
    const w = Math.ceil(window.innerWidth / p);
    const h2 = Math.ceil(window.innerHeight / p);
    this.canvas.width = w;
    this.canvas.height = h2;
    this.layout = layoutFor(w, h2);
    this.backdrop = document.createElement("canvas");
    this.backdrop.width = w;
    this.backdrop.height = h2;
    paintBackdrop(this.backdrop.getContext("2d"), this.layout);
    this.stars = starField(this.layout);
    const n = Math.round(w * h2 / 260);
    this.flakes = Array.from({ length: n }, (_, i) => ({ x: i * 37 % w, y: i * 53 % h2, v: 0.08 + i * 13 % 10 / 60, drift: i % 7 / 7 }));
    this.dirty = true;
  }
  setElevation(ft2, animate) {
    const t = Math.min(1, Math.max(0, ft2 / SUMMIT_FT));
    const now = performance.now();
    this.fromT = animate && !this.reducedMotion() ? this.currentT(now) : t;
    this.toT = t;
    this.climbStart = now;
    this.dirty = true;
  }
  setMood(mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    const target = mood === "stamp" ? this.followZoom() : 1;
    const now = performance.now();
    this.zoomFrom = this.reducedMotion() ? target : this.currentZoom(now);
    this.zoomTo = target;
    this.zoomStart = now;
    this.dirty = true;
  }
  followZoom() {
    return 2;
  }
  currentZoom(now) {
    const f = Math.min(1, (now - this.zoomStart) / ZOOM_MS);
    return this.zoomFrom + (this.zoomTo - this.zoomFrom) * easeOut(f);
  }
  lonePine() {
    this.flashUntil = performance.now() + 700;
    this.pines.push(this.toT);
    this.burst(this.moosePoint(this.toT), ["#d9a93e", "#f2c14e", "#f4eedd"], 26);
    this.dirty = true;
  }
  puff() {
    const p = this.moosePoint(this.currentT(performance.now()));
    this.burst({ x: p.x, y: p.y - 2 }, ["#f4eedd", "#cfd6cc"], 8, 0.4);
  }
  sit() {
    this.sitUntil = performance.now() + 1600;
    this.puff();
  }
  summit(rankId) {
    if (rankId === "summit_push" || rankId === "summit") {
      this.fireworksUntil = performance.now() + (rankId === "summit" ? 6e3 : 3500);
      this.nextBurst = 0;
    }
    this.dirty = true;
  }
  moosePoint(t) {
    return trailPoint(this.layout, t);
  }
  currentT(now) {
    const f = Math.min(1, (now - this.climbStart) / CLIMB_MS);
    return this.fromT + (this.toT - this.fromT) * easeInOut(f);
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
    const reduced = this.reducedMotion();
    const animating = now - this.zoomStart < ZOOM_MS || now - this.climbStart < CLIMB_MS || now < this.flashUntil || now < this.sitUntil || now < this.fireworksUntil || this.particles.length > 0;
    if (reduced && !this.dirty && !animating) return;
    this.dirty = false;
    this.draw(now, reduced);
  }
  draw(now, reduced) {
    const { ctx, layout: l } = this;
    ctx.imageSmoothingEnabled = false;
    const t = this.currentT(now);
    const p = this.moosePoint(t);
    const zoom = this.currentZoom(now);
    if (zoom > 1) {
      const vw = l.w / zoom;
      const vh = l.h / zoom;
      const anchorY = l.h > l.w ? 0.72 : 0.62;
      const sx = Math.min(Math.max(p.x - vw / 2, 0), l.w - vw);
      const sy = Math.min(Math.max(p.y - vh * anchorY, 0), l.h - vh);
      this.view = { zoom, ox: Math.round(-sx * zoom), oy: Math.round(-sy * zoom) };
    } else {
      this.view = { zoom: 1, ox: 0, oy: 0 };
    }
    ctx.setTransform(this.view.zoom, 0, 0, this.view.zoom, this.view.ox, this.view.oy);
    ctx.drawImage(this.backdrop, 0, 0);
    if (!reduced) this.drawClouds(now);
    if (!reduced) this.drawAurora(now);
    for (const s of this.stars) {
      const on = s.twinkle < 0 || reduced || Math.sin(now / 600 + s.twinkle) > -0.4;
      if (!on) continue;
      ctx.fillStyle = s.twinkle < 0 ? "#9fb0a2" : "#f4eedd";
      ctx.fillRect(s.x, s.y, 1, 1);
    }
    for (const t2 of this.pines) {
      const p2 = this.moosePoint(t2);
      drawSprite(ctx, PINE, p2.x - 7, p2.y - 6, { g: "#d9a93e", t: "#a97c1f" });
    }
    const climbing = now - this.climbStart < CLIMB_MS && this.toT !== this.fromT;
    const stepFrame = Math.floor(now / 140) % 2 === 0;
    const sitting = now < this.sitUntil;
    const frame = sitting ? MOOSE_FRAMES.sit : climbing && stepFrame ? MOOSE_FRAMES.step : MOOSE_FRAMES.stand;
    const bob = climbing && stepFrame ? -1 : 0;
    const flip = p.dir < 0;
    const mx = p.x - 8;
    const my = p.y - frame.length + bob;
    const lanternX = flip ? mx + 2 : mx + 13;
    const glow = 0.12 + (reduced ? 0 : Math.sin(now / 180) * 0.03);
    for (let r2 = 9; r2 >= 3; r2 -= 3) {
      ctx.fillStyle = `rgba(242, 193, 78, ${glow * (1.4 - r2 / 9)})`;
      ctx.fillRect(lanternX - r2, my + 8 - r2, r2 * 2 + 1, r2 * 2 + 1);
    }
    drawSprite(ctx, frame, Math.round(mx), Math.round(my), PALETTE, flip);
    this.publishMoose(p.x, my);
    if (!reduced) {
      const [lx, ly] = l.trail[0];
      for (let i = 0; i < 6; i++) {
        const age = (now / 900 + i / 6) % 1;
        const sx = Math.round(lx - 7 + Math.sin(age * 5 + i) * 1.5 + age * 4);
        const sy = Math.round(ly - 9 - age * 14);
        ctx.fillStyle = `rgba(207, 214, 204, ${0.45 * (1 - age)})`;
        ctx.fillRect(sx, sy, age > 0.5 ? 2 : 1, 1);
      }
    }
    this.particles = this.particles.filter((q) => q.life < q.max);
    for (const q of this.particles) {
      q.life += 1;
      q.x += q.vx;
      q.y += q.vy;
      q.vy += 0.02;
      ctx.fillStyle = q.color;
      ctx.fillRect(Math.round(q.x), Math.round(q.y), 1, 1);
    }
    if (now < this.fireworksUntil && now > this.nextBurst && !reduced) {
      this.nextBurst = now + 380 + Math.random() * 300;
      const colors = [["#d9a93e", "#f2c14e"], ["#6fa77f", "#f4eedd"], ["#7b6bb0", "#e6dab8"], ["#c8553d", "#f2c14e"]][Math.floor(Math.random() * 4)];
      this.burst({ x: l.cx + (Math.random() - 0.5) * l.w * 0.5, y: l.summitY * (0.25 + Math.random() * 0.5) }, colors, 22, 0.8);
    }
    if (!reduced) {
      ctx.fillStyle = "rgba(244, 238, 221, 0.75)";
      for (const f of this.flakes) {
        f.y += f.v;
        f.x += Math.sin(now / 1200 + f.drift * 6) * 0.08;
        if (f.y > l.h) {
          f.y = -1;
          f.x = (f.x + 17) % l.w;
        }
        ctx.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
    }
    if (!reduced) this.drawShootingStar(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (now < this.flashUntil) {
      const a = (this.flashUntil - now) / 700;
      ctx.fillStyle = `rgba(217, 169, 62, ${0.35 * a})`;
      ctx.fillRect(0, 0, l.w, l.h);
    }
    if (this.mood === "focus") {
      ctx.fillStyle = "rgba(4, 12, 8, 0.25)";
      ctx.fillRect(0, 0, l.w, l.h);
    }
  }
  /** Where the moose is on screen, as CSS variables, for the tier sweep line. */
  publishMoose(x, y) {
    const scale = this.canvas.clientWidth / Math.max(1, this.canvas.width);
    const sx = Math.round((x * this.view.zoom + this.view.ox) * scale);
    const sy = Math.round((y * this.view.zoom + this.view.oy) * scale);
    const key = `${sx},${sy}`;
    if (key === this.lastPublished) return;
    this.lastPublished = key;
    const root = document.documentElement.style;
    root.setProperty("--moose-x", `${sx}px`);
    root.setProperty("--moose-y", `${sy}px`);
  }
  /** Three slow pixel clouds drifting across the upper sky. */
  drawClouds(now) {
    const { ctx, layout: l } = this;
    for (let i = 0; i < 3; i++) {
      const speed = 4e-3 + i * 15e-4;
      const width = 14 + i * 6;
      const x = Math.round((now * speed + i * l.w * 0.4) % (l.w + width * 2) - width);
      const y = Math.round(l.h * (0.08 + i * 0.09));
      ctx.fillStyle = i === 0 ? "rgba(46, 72, 74, 0.55)" : "rgba(36, 60, 62, 0.5)";
      ctx.fillRect(x, y, width, 2);
      ctx.fillRect(x + 3, y - 1, width - 7, 1);
      ctx.fillRect(x + 5, y - 2, Math.max(2, width - 12), 1);
      ctx.fillStyle = "rgba(120, 150, 140, 0.25)";
      ctx.fillRect(x + 4, y - 2, Math.max(2, width - 12), 1);
    }
  }
  /** Slow green and violet ribbons across the sky. */
  drawAurora(now) {
    const { ctx, layout: l } = this;
    const bands = [
      ["rgba(95, 181, 133, 0.16)", 0.2, 0],
      ["rgba(123, 107, 176, 0.13)", 0.29, 2.1],
      ["rgba(95, 181, 133, 0.10)", 0.36, 4.2]
    ];
    for (const [color, base, phase] of bands) {
      ctx.fillStyle = color;
      for (let x = 0; x < l.w; x += 2) {
        const y = Math.round(l.h * base + Math.sin(x * 0.045 + now / 4e3 + phase) * 5 + Math.sin(x * 0.11 + now / 2600) * 2);
        const hgt = 4 + Math.round((Math.sin(x * 0.07 + now / 3e3 + phase) + 1) * 3);
        if (y + hgt < (l.top[x] ?? l.h)) ctx.fillRect(x, y, 2, hgt);
      }
    }
  }
  drawShootingStar(now) {
    const { ctx, layout: l } = this;
    if (!this.shooting && now > this.shootingAt) {
      this.shooting = { x: Math.random() * l.w * 0.7, y: Math.random() * l.summitY * 0.4, t: now };
      this.shootingAt = now + 7e3 + Math.random() * 9e3;
    }
    const s = this.shooting;
    if (!s) return;
    const age = (now - s.t) / 700;
    if (age >= 1) {
      this.shooting = null;
      return;
    }
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = `rgba(244, 238, 221, ${(1 - age) * (1 - i / 6)})`;
      ctx.fillRect(Math.round(s.x + age * 40 - i * 2), Math.round(s.y + age * 14 - i * 0.7), 1, 1);
    }
  }
  destroy() {
    cancelAnimationFrame(this.raf);
  }
};
function paintStill(ctx, w, h2, elevationFt2, lonePines) {
  const l = layoutFor(w, h2);
  paintBackdrop(ctx, l);
  for (const s of starField(l)) {
    ctx.fillStyle = s.twinkle < 0 ? "#9fb0a2" : "#f4eedd";
    ctx.fillRect(s.x, s.y, 1, 1);
  }
  const t = Math.min(1, elevationFt2 / SUMMIT_FT);
  for (let i = 0; i < lonePines; i++) {
    const p2 = trailPoint(l, Math.max(0, t - 0.04 * (i + 1)));
    drawSprite(ctx, PINE, p2.x - 7, p2.y - 6, { g: "#d9a93e", t: "#a97c1f" });
  }
  const p = trailPoint(l, t);
  drawSprite(ctx, MOOSE_FRAMES.stand, p.x - 8, p.y - MOOSE_FRAMES.stand.length, PALETTE, p.dir < 0);
  return l;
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
function passed(from, to) {
  return LANDMARKS.filter((l) => l.ft > from && l.ft <= to);
}
function nextAbove(at) {
  return LANDMARKS.find((l) => l.ft > at) ?? null;
}
function highestReached(at) {
  return [...LANDMARKS].reverse().find((l) => l.ft <= at) ?? LANDMARKS[0];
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
  miss: "Not on our list yet. Keep going.",
  ambiguous: "That\u2019s close to more than one answer. Be more specific.",
  invalid: "Type an answer first.",
  too_long: "That\u2019s too long for an answer.",
  network: "Connection trouble. Try again.",
  limit: "That\u2019s a lot of guesses. This prompt is out of tries."
};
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
      h("li", {}, `${promptCount} prompts a day, the same for everyone. Each one names a category, like \u201CName a piece of Dartmouth slang.\u201D`),
      h("li", {}, `You have ${answerSeconds} seconds to type one answer. Wrong guesses are free; keep trying until the clock runs out.`),
      h("li", {}, "Any valid answer climbs. Rarer answers climb higher."),
      h("li", {}, "Your first accepted answer locks in. One climb per day, new every midnight Eastern.")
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
function promptScreen(climb, onSubmitted) {
  const index = climb.index;
  const prompt = climb.prompts[index];
  const total = climb.prompts.length;
  const seconds = Math.round(climb.answerMs / 1e3);
  const pips = h(
    "ol",
    { class: "pips", "aria-label": `Prompt ${index + 1} of ${total}` },
    ...climb.prompts.map((_, i) => {
      const r2 = climb.results[i];
      const tier = r2 && r2.outcome.kind === "accepted" ? r2.outcome.tier : r2 ? "timeout" : null;
      return h("li", {
        class: `pip${i === index ? " pip--current" : ""}`,
        style: tier ? `--chip: var(--tier-${tier})` : null,
        "data-done": r2 ? "true" : null
      });
    })
  );
  const clock = h("span", { class: "clock", role: "timer", "aria-live": "off" }, String(seconds));
  const blocks = Array.from({ length: seconds }, () => h("i"));
  const trail = h("div", { class: "trail-timer", "aria-hidden": "true" }, ...blocks);
  const ready = h("span", { class: "trail-timer__ready" }, "Get ready");
  const timerWrap = h("div", { class: "trail-timer__wrap" }, trail, ready);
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
  const go = h("button", { class: "btn answer__go", type: "submit" }, "Go");
  const ghostTyped = h("span", { style: "color: transparent" });
  const ghostFix = h("span", { class: "answer__fix", style: "color: var(--answer-fix, #2f7a4a); font-weight: 700" });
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
  input.addEventListener("input", () => climb.clearSuggestion());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (climb.phase !== "answering" || climb.submitting) return;
    const sug = climb.suggestion;
    onSubmitted(sug && sug.index === index ? sug.canonical : input.value);
  });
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
      whiteSpace: "pre",
      overflow: "hidden",
      pointerEvents: "none",
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing
    });
  };
  const card = h(
    "div",
    { class: "frame prompt-card" },
    h("div", { class: "prompt-card__top" }, pips, h("span", { class: "prompt-card__count" }, `${index + 1} of ${total}`), clock),
    h("h1", { class: "prompt-card__text", id: "prompt-text" }, prompt.text),
    prompt.scope ? h("p", { class: "prompt-card__scope" }, prompt.scope) : null,
    form,
    timerWrap,
    feedback
  );
  const el = h("section", { class: "screen screen--prompt", "aria-labelledby": "prompt-text" }, card);
  let lastWhole = -1;
  let lastFeedback = null;
  let lastSuggestion = null;
  let announced5 = false;
  const refresh = () => {
    const answering = climb.phase === "answering";
    card.dataset.phase = climb.phase;
    go.disabled = !answering || climb.submitting;
    go.replaceChildren(climb.submitting ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : "Go");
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
      feedback.textContent = fb ? FEEDBACK[fb] : "";
      feedback.dataset.kind = fb ?? "";
      if (fb === "miss" || fb === "ambiguous") {
        form.classList.remove("shake");
        void form.offsetWidth;
        form.classList.add("shake");
        input.select();
      }
    }
  };
  const frame = (now) => {
    const left = climb.phase === "answering" ? climb.timeLeft(now) : climb.answerMs;
    const whole = Math.ceil(left / 1e3);
    const frac = left % 1e3 / 1e3;
    if (whole !== lastWhole) {
      lastWhole = whole;
      clock.textContent = String(whole);
      blocks.forEach((b, i) => {
        b.dataset.state = i < whole - 1 ? "full" : i === whole - 1 ? "draining" : "empty";
      });
      const low = climb.phase === "answering" && whole <= 5;
      card.dataset.low = String(low);
      if (low && !announced5) {
        announced5 = true;
        clock.setAttribute("aria-label", "5 seconds left");
        const live = document.getElementById("live");
        if (live) live.textContent = "5 seconds left";
      }
    }
    const draining = blocks[whole - 1];
    if (draining) draining.style.setProperty("--fill", String(climb.phase === "answering" ? frac || 1 : 1));
    const since = climb.submittedAt;
    const checking = since !== null && now - since > 700;
    if (checking !== (feedback.dataset.kind === "checking")) {
      if (checking) {
        feedback.textContent = "New one? Checking it\u2026";
        feedback.dataset.kind = "checking";
      } else if (feedback.dataset.kind === "checking") {
        feedback.textContent = "";
        feedback.dataset.kind = "";
        lastFeedback = null;
        refresh();
      }
    }
    ready.textContent = climb.phase === "read_in" ? `Clock starts in ${Math.ceil(climb.readInLeft(now) / 1e3)}` : "";
  };
  refresh();
  return {
    key: `prompt:${index}`,
    el,
    refresh,
    frame,
    focusTarget: () => input
  };
}

// web/src/screens/stamp.ts
var AUTO_ADVANCE_MS = 3800;
var COUNT_MS = 1700;
function stampScreen(climb, opts) {
  const index = climb.index;
  const result = climb.results[index];
  const last = index + 1 >= climb.prompts.length;
  const prompt = climb.prompts[index];
  const accepted = result.outcome.kind === "accepted" ? result.outcome : null;
  const tier = accepted ? TIERS[accepted.tier] : null;
  const n = climb.prompts.length;
  const before = summarize(climb.results.slice(0, index), n).elevationFt;
  const after = summarize(climb.results.slice(0, index + 1), n).elevationFt;
  const gained = after - before;
  const crossed = passed(before, after);
  const upNext = nextAbove(after);
  const next = h("button", { class: "btn btn--wide", type: "button" });
  const error = h("p", { class: "stamp__error", role: "alert" });
  const meter = h("div", { class: "stamp__meter", "aria-hidden": "true" }, h("i"));
  next.addEventListener("click", () => {
    cancelAuto();
    opts.onNext();
  });
  const badge = h(
    "div",
    {
      class: `stamp__badge${accepted?.tier === "lone_pine" ? " stamp__badge--lone" : ""}`,
      style: `--chip: var(--tier-${accepted?.tier ?? "timeout"})`,
      "data-tier": accepted?.tier ?? "timeout"
    },
    h("span", { class: "stamp__tier" }, tier ? tier.label : "Out of time"),
    h("span", { class: "stamp__points" }, accepted ? `+${accepted.points}` : "+0")
  );
  const counter = h("span", { class: "stamp__elev-value" }, before.toLocaleString("en-US"));
  const climbLine = h(
    "div",
    { class: "stamp__climb", "aria-hidden": "true" },
    h("span", { class: "stamp__elev" }, counter, h("span", { class: "stamp__elev-unit" }, " ft")),
    h("span", { class: "stamp__gain" }, gained > 0 ? `+${gained.toLocaleString("en-US")} ft` : "holding")
  );
  const landmark = crossed.length ? h("p", { class: "stamp__landmark" }, h("span", { class: "stamp__landmark-kicker" }, "Passed"), crossed[crossed.length - 1].label) : upNext ? h("p", { class: "stamp__landmark stamp__landmark--next" }, h("span", { class: "stamp__landmark-kicker" }, "Next"), `${upNext.label}, ${(upNext.ft - after).toLocaleString("en-US")} ft up`) : null;
  const card = h(
    "div",
    { class: "frame stamp", "data-result": accepted ? "accepted" : "timeout" },
    h("p", { class: "stamp__prompt" }, `${index + 1} of ${n}. ${prompt.text}`),
    h(
      "div",
      { class: "stamp__row" },
      badge,
      h(
        "div",
        { class: "stamp__said" },
        accepted ? h("p", { class: "stamp__answer" }, climb.lastCorrected ? "Read as " : "You said ", h("strong", {}, accepted.canonical)) : null,
        h("p", { class: "stamp__line" }, tier ? tier.stamp : TIMEOUT_MESSAGE),
        climb.lastJudged ? h("p", { class: "stamp__judged" }, "New answer: not on our list yet, so the trail judge checked it.") : null
      )
    ),
    climbLine,
    landmark,
    climb.resumedTimeout ? h("p", { class: "stamp__note" }, "You left mid-prompt, so it counted as out of time.") : null,
    next,
    meter,
    error
  );
  const sweep = h(
    "div",
    { class: "sweep", "aria-hidden": "true", style: `--chip: var(--tier-${accepted?.tier ?? "timeout"})` },
    h("span", { class: "sweep__line" }),
    h("span", { class: "sweep__label sweep__label--left" }, tier ? tier.label : "Out of time"),
    h("span", { class: "sweep__label sweep__label--right" }, `${after.toLocaleString("en-US")} ft`),
    h("span", { class: "sweep__pop" }, accepted ? `+${accepted.points}` : "+0")
  );
  const el = h("section", {
    class: "screen screen--stamp",
    "aria-label": `${tier ? tier.label : "Out of time"}. Now at ${after.toLocaleString("en-US")} feet.`
  }, card);
  document.body.append(sweep);
  let autoTimer;
  const cancelAuto = () => {
    clearTimeout(autoTimer);
    meter.hidden = true;
  };
  if (opts.autoAdvance && !climb.resumedTimeout) {
    meter.style.setProperty("--ms", `${AUTO_ADVANCE_MS}ms`);
    autoTimer = setTimeout(opts.onNext, AUTO_ADVANCE_MS);
  } else {
    meter.hidden = true;
  }
  el.addEventListener("pointerdown", cancelAuto);
  const refresh = () => {
    const busy = climb.busy === "starting";
    next.disabled = busy;
    next.replaceChildren(busy ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : climb.error ? "Try again" : last ? "Reach the summit" : "Next prompt");
    error.textContent = climb.error ?? "";
    if (climb.error) cancelAuto();
  };
  refresh();
  const startedAt = performance.now();
  const reduced = prefersReducedMotion();
  let lastShown = -1;
  const frame = () => {
    const f = reduced ? 1 : Math.min(1, (performance.now() - startedAt) / COUNT_MS);
    const eased = f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
    const value = Math.round(before + gained * eased);
    if (value !== lastShown) {
      lastShown = value;
      counter.textContent = value.toLocaleString("en-US");
    }
    if (f >= 1 && card.dataset.landed !== "true") card.dataset.landed = "true";
  };
  const destroy = () => {
    cancelAuto();
    sweep.classList.add("sweep--out");
    setTimeout(() => sweep.remove(), 300);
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
    h("p", { class: "climblog__title" }, "Climb log", h("span", {}, " \xB7 higher = rarer \xB7 tap one to see every answer")),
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
    h("li", {}, h("strong", {}, String(Math.max(1, streak))), Math.max(1, streak) === 1 ? " trail day" : " trail days in a row"),
    h("li", {}, h("strong", {}, String(pines)), pines === 1 ? " Lone Pine" : " Lone Pines"),
    landmark.kind === "start" ? null : h("li", { class: "summit__chip-wide" }, "Reached: ", h("strong", {}, landmark.label))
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
    h("p", { class: "hist__caption" }, `Higher than ${d.percentile}% of today\u2019s climbers`),
    h("p", { class: "hist__note" }, d.players ? `Estimate shifted by ${d.players.toLocaleString("en-US")} real climb${d.players === 1 ? "" : "s"} today.` : "Estimated from how common today\u2019s answers are, until real climbs come in.")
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
function trailheadScreen(props) {
  const start = h("button", { class: "btn btn--wide btn--big", type: "button" });
  start.addEventListener("click", props.onStart);
  const howto = h("button", { class: "linkish", type: "button" }, "How to play");
  howto.addEventListener("click", props.onHowTo);
  const error = h("p", { class: "trailhead__error", role: "alert" });
  const refreshButton = (busy, message) => {
    start.disabled = busy;
    start.replaceChildren(busy ? h("span", { class: "loader loader--inline", "aria-hidden": "true" }, h("i"), h("i"), h("i")) : "Start today\u2019s climb");
    if (busy) start.setAttribute("aria-label", "Starting");
    else start.removeAttribute("aria-label");
    error.textContent = message ? `${message} Tap start to try again.` : "";
  };
  const sync = () => {
    const st = props.status();
    refreshButton(st.busy, st.error);
  };
  sync();
  const ladder = h(
    "ol",
    { class: "mini-ladder", "aria-label": "Answer tiers, from common to rare" },
    ...TIER_IDS.map(
      (t) => h("li", { style: `--chip: var(--tier-${t}); --h: ${Math.round(TIERS[t].points / 100 * 100)}%` }, h("span", { class: "mini-ladder__bar" }), h("span", { class: "mini-ladder__label" }, TIERS[t].label), h("span", { class: "mini-ladder__pts" }, String(TIERS[t].points)))
    )
  );
  const el = h(
    "section",
    { class: "screen screen--trailhead", "aria-labelledby": "trailhead-title" },
    h(
      "div",
      { class: "trailhead__hero" },
      h("h1", { class: "wordmark", id: "trailhead-title" }, "DARTILLION"),
      h("p", { class: "trailhead__kicker" }, "The daily climb")
    ),
    h(
      "div",
      { class: "frame frame--night trailhead__card" },
      props.challengeLine ? h("p", { class: "trailhead__challenge" }, props.challengeLine) : null,
      h(
        "p",
        { class: "trailhead__pitch" },
        `${props.promptCount} Dartmouth prompts. ${props.answerSeconds} seconds each. Any right answer climbs; rarer answers climb higher.`
      ),
      props.firstVisit ? ladder : null,
      start,
      error,
      h(
        "p",
        { class: "trailhead__meta" },
        `Climb #${props.climbNumber}. New climb every midnight Eastern.`,
        props.relaxed ? " Relaxed timer is on." : ""
      ),
      h("p", { class: "trailhead__links" }, howto),
      props.persistent ? null : h("p", { class: "trailhead__warn" }, "This browser isn\u2019t saving data, so your streak won\u2019t survive a reload.")
    )
  );
  return { key: "trailhead", el, focusTarget: () => start, refresh: sync };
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
        challengeLine: this.todaysChallenge() ? `A friend reached ${this.todaysChallenge().ft.toLocaleString("en-US")} ft on today\u2019s climb. Can you climb higher?` : null
      });
    }
    if (key.startsWith("stamp:")) {
      return stampScreen(climb, {
        autoAdvance: !prefersReducedMotion(),
        onNext: () => void climb.next()
      });
    }
    this.lastLowSecond = -1;
    return promptScreen(climb, (input) => {
      this.d.effects.tap();
      void climb.submit(input);
    });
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
      setTimeout(() => o.remove(), 260);
    }
    stage.append(screen.el);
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
function createAltimeter(root) {
  const top = GAME_CONFIG.summitFt;
  const pct = (ft2) => `${ft2 / top * 100}%`;
  const readout = h("span", { class: "alt__readout" }, "0 ft");
  const marker = h("div", { class: "alt__marker" }, readout);
  const rail = h(
    "div",
    { class: "alt__rail" },
    ...[1e3, 2e3, 3e3, 4e3].map((ft2) => h("span", { class: "alt__tick", style: `bottom: ${pct(ft2)}` }, `${ft2 / 1e3}k`)),
    ...LANDMARKS.filter((l) => l.kind !== "start").map(
      (l) => h("span", { class: `alt__mark alt__mark--${l.kind}`, style: `bottom: ${pct(l.ft)}`, "data-ft": String(l.ft) }, h("span", { class: "alt__label" }, l.kind === "summit" ? "Summit" : l.label))
    ),
    marker
  );
  root.replaceChildren(rail);
  root.setAttribute("aria-hidden", "true");
  let shown = 0;
  let raf = 0;
  const render = (ft2) => {
    marker.style.bottom = pct(ft2);
    readout.textContent = `${Math.round(ft2).toLocaleString("en-US")} ft`;
    for (const m of rail.querySelectorAll(".alt__mark")) m.dataset.passed = String(Number(m.dataset.ft) <= ft2);
  };
  render(0);
  return {
    set(ft2, animate) {
      cancelAnimationFrame(raf);
      const from = shown;
      shown = ft2;
      if (!animate || ft2 <= from) return render(ft2);
      const start = performance.now();
      const dur = 1500;
      const stepFrame = (now) => {
        const f = Math.min(1, (now - start) / dur);
        render(from + (ft2 - from) * (f >= 1 ? 1 : Math.floor(f * 8) / 8));
        if (f < 1) raf = requestAnimationFrame(stepFrame);
      };
      raf = requestAnimationFrame(stepFrame);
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
    setMood: (m) => scene2?.setMood(m)
  };
}

// web/src/ui/icons.ts
var wrap = (rects) => `<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false" fill="currentColor">${rects}</svg>`;
var r = (x, y, w = 1, h2 = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h2}"/>`;
var ICONS = {
  help: wrap(r(4, 1, 4) + r(3, 2) + r(8, 2) + r(8, 3) + r(7, 4) + r(6, 5) + r(5, 6, 2) + r(5, 9, 2, 2)),
  stats: wrap(r(1, 7, 2, 4) + r(5, 4, 2, 7) + r(9, 1, 2, 10)),
  soundOn: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4, 1, 4) + r(9, 2, 1, 1) + r(10, 3, 1, 6) + r(9, 9, 1, 1)),
  soundOff: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4) + r(8, 5) + r(9, 6) + r(10, 7) + r(10, 4) + r(9, 5) + r(8, 6) + r(7, 7)),
  settings: wrap(r(5, 0, 2, 2) + r(5, 10, 2, 2) + r(0, 5, 2, 2) + r(10, 5, 2, 2) + r(3, 2, 6, 1) + r(2, 3, 1, 6) + r(9, 3, 1, 6) + r(3, 9, 6, 1) + r(5, 5, 2, 2)),
  close: wrap(r(2, 2) + r(3, 3) + r(4, 4) + r(5, 5, 2, 2) + r(7, 7) + r(8, 8) + r(9, 9) + r(9, 2) + r(8, 3) + r(7, 4) + r(4, 7) + r(3, 8) + r(2, 9))
};

// web/src/shell.ts
var MARQUEE_ITEMS = [
  "BUS TO THE LODJ NOW BOARDING",
  "SUNRIKE 3:00 AM",
  "FOCO DARK SIDE",
  "BLITZ (1)",
  "SALTY DOG RAG",
  "FLAIR REQUIRED",
  "D-PLAN: ON OFF ON",
  "FFB",
  "BIG WEEKEND",
  "OCCOM POND",
  "SUMMIT 4,802 FT",
  "NEW CLIMB EVERY MIDNIGHT ET"
];
var SIGN_STYLES = ["trail", "gold", "parchment", "ember", "night", "violet"];
function renderMarquee(el) {
  const items = () => MARQUEE_ITEMS.map((t, i) => h("span", { class: `marquee__item sign sign--${SIGN_STYLES[i % SIGN_STYLES.length]}` }, t));
  el.replaceChildren(h("div", { class: "marquee__track" }, ...items(), ...items()));
}
function renderTopbar(el, handlers) {
  const meta = h("span", { class: "topbar__meta" });
  const sound2 = h("button", { class: "icon-btn", type: "button", "aria-label": "Sound", "aria-pressed": "true" });
  sound2.addEventListener("click", handlers.onToggleSound);
  const button = (label, icon, fn) => {
    const b = h("button", { class: "icon-btn", type: "button", "aria-label": label, title: label }, svg(icon));
    b.addEventListener("click", fn);
    return b;
  };
  el.replaceChildren(
    h("div", { class: "topbar__left" }, h("p", { class: "topbar__mark" }, "DARTILLION"), meta),
    h(
      "nav",
      { class: "topbar__actions", "aria-label": "Game menu" },
      sound2,
      button("How to play", ICONS.help, handlers.onHelp),
      button("Your stats", ICONS.stats, handlers.onStats),
      button("Settings", ICONS.settings, handlers.onSettings)
    )
  );
  return {
    setMeta(text) {
      meta.textContent = text;
    },
    setSound(on) {
      sound2.setAttribute("aria-pressed", String(on));
      sound2.title = on ? "Sound on" : "Sound off";
      sound2.replaceChildren(svg(on ? ICONS.soundOn : ICONS.soundOff));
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
      const close = h("button", { class: "icon-btn sheet__close", type: "button", "aria-label": "Close" }, svg(ICONS.close));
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
renderMarquee(document.getElementById("marquee"));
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
app = new App({
  api: httpApi,
  store,
  stage: document.getElementById("stage"),
  root: document.getElementById("app"),
  sheet,
  topbar,
  effects: createEffects(scene, sound),
  altimeter: createAltimeter(document.getElementById("altimeter")),
  previewDate: new URLSearchParams(location.search).get("date"),
  challenge: parseChallenge(location.search)
});
void app.boot();
//# sourceMappingURL=app.js.map
