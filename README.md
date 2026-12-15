# Dartillion

A daily Dartmouth rare-answer game. Five open prompts, 25 seconds each. Any valid answer climbs Mount Moosilauke; rarer answers climb higher, and a perfect day lands on the 4,802-foot summit.

## Requirements

- Node 20.11 or later
- For browser tests: Playwright’s Chromium (`npx playwright install chromium`)

## Quick start

```sh
npm install
npm run dev
```

Open http://localhost:5173. The dev server builds content, watches the client, and serves draft prompts. Preview any day with `?date=YYYY-MM-DD`, for example http://localhost:5173/?date=2027-01-04 (the one hand-scheduled day).

Content changes need a dev-server restart. Client code rebuilds on save; reload the page.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Content build, client watch, local server with dev rules |
| `npm run build` | Content build (fails on content errors), then production client bundle into `dist/` |
| `npm start` | Serves `dist/` and the API with production rules; add `-- --dev` for dev rules |
| `npm test` | Unit and integration tests (engine, content, server handlers, client controller, storage) |
| `npm run test:e2e` | Browser tests in headless Chromium; run `npm run build` first |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | Strict TypeScript (unused code, missing returns) plus the content linter |
| `npm run check` | lint, unit tests and build |
| `npm run content:lint` | Content rules; `-- --production` applies launch rules |
| `npm run content:build` | Writes `generated/public-catalog.json` and `generated/answer-bank.server.json` |
| `npm run content:report` | Writes `reports/tier-report.md`, the per-answer rarity rationale |
| `npm run play` | Terminal version of the game on the real engine |

## Dev rules vs production rules

| | `npm run dev`, `npm start -- --dev` | `npm start`, Vercel |
|---|---|---|
| Prompts served | verified, sourced and draft | verified only |
| `?date=` previews | yes | ignored |

With today’s content (no verified prompts), production rules respond to `/api/today` with `503 no_climb`, and the game shows “No climb yet.” That is intentional. To run a beta anyway, set `DARTILLION_ALLOW_UNVERIFIED=1`.

## Environment variables

| Variable | Purpose |
|---|---|
| `DARTILLION_SECRET` | HMAC secret for start tokens. **Set this in production.** A dev default is used otherwise. |
| `DARTILLION_ALLOW_UNVERIFIED` | `1` serves sourced and draft prompts |
| `DARTILLION_ALLOW_DATE_OVERRIDE` | `1` honors `?date=` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional answer counting for later rarity tuning. Without them nothing is counted. |
| `PORT` | Local server port (default 5173) |

## How it fits together

```
content/*.yaml ──content:build──▶ generated/answer-bank.server.json   (server only)
                               └▶ generated/public-catalog.json       (prompt text)
web/ ──esbuild──▶ dist/  (static client)
server/ handlers ◀── scripts/serve.ts (local)  or  api/*.ts (Vercel Functions)
```

- **`src/`**: the engine (state machine, scoring, matching, rarity rubric, dates, selection) and the content pipeline. Pure TypeScript.
- **`server/`**: four endpoints as pure functions. `GET /api/today` (date, climb number, prompt text), `POST /api/start` (signed start token for one prompt), `POST /api/answer` (checks one input), `POST /api/reveal` (Lone Pines and examples, only with a token for every prompt). Answer data never reaches the browser beyond the result of each guess, and counts are never returned.
- **`web/src/climb.ts`**: the client controller around the engine. One answer in flight at a time; the clock holds briefly for an on-time answer still in flight; each prompt’s token is fetched before it appears; progress is saved on every change, and a refresh mid-prompt counts that prompt as a timeout.
- **`web/src/`** otherwise: screens, the pixel scene (`scene/`), synthesized sound (`audio.ts`), sharing (`share.ts`, `share-image.ts`), local storage and stats.

The client is framework-free TypeScript bundled with esbuild. The blueprint called for Next.js; it wasn’t installable in the build environment, and nothing here needs it.

## The daily challenge

- A day is a calendar date in Hanover (America/New_York). It resets at midnight Eastern; yesterday’s climb can still be finished just after midnight.
- The server uses `content/schedule.yaml` when it lists the date. Otherwise it picks deterministically: same date and content, same five prompts, on every server.
- The fallback respects slots, distinct families and a 180-day rerun cooldown. When the bank is too small for that, it reuses the least recently used prompts instead of failing.

## Scoring

Each accepted answer has a tier: Prospie 10, Tour Guide 15, Trippee 30, Croo 60, Rauner Regular 85, Lone Pine 100. A timeout scores 0. Elevation is `round(total / 500 × 4,802)` feet; climb ranks run from Lodj Lounger to Summit. Tiers are estimated from documented signals (see `docs/CONTENT_GUIDE.md`), and the numbers live only in `src/engine/config.ts` and `src/engine/tiers.ts`.

## Adding questions

1. Copy a file in `content/prompts/` to `FAMILY-NNNN.yaml` and follow `docs/CONTENT_GUIDE.md`.
2. Add every source to `content/sources.yaml`.
3. `npm run content:lint` until it has no errors, then `npm run content:report` and read your prompt’s table.
4. Play it: add a day to `content/schedule.yaml` and run `npm run dev` with `?date=` for that day.
5. A reviewer adds their name to `reviewers`, sets each answer to `verification: verified` after checking it, and sets `status: verified`.

## Player data

Stored in one `localStorage` entry (`dartillion:v1`): an anonymous device id, settings, finished climbs and the in-progress climb. No accounts. If storage is unavailable the game runs in memory and says streaks won’t be saved.

## Deploying to Vercel

`vercel.json` sets the build command (`npm run build`), the output directory (`dist`), and includes `generated/**` in the `api/*.ts` functions.

1. Import the repo in Vercel; leave the framework preset as “Other.”
2. Set `DARTILLION_SECRET` (a long random string), plus optional Upstash variables.
3. Deploy.

This configuration has **not** been deployed or tested on Vercel. The handlers are tested through the local server and directly. Things to check on the first deploy: that `api/*.ts` functions find `generated/` (via `includeFiles`), and that requests reach `/api/today` and friends.

## Tests

- `npm test`: 94 tests. Engine and content rules, server handlers with a fake clock, the client controller played against the real handlers (double submits, answers in flight at the deadline, network failures, refresh and resume), storage and streaks.
- `npm run test:e2e`: 8 browser tests on phone (390×844) and desktop (1440×900). Full climb with misses and typo correction, sharing (copied text and a 1080×1350 PNG), refresh mid-prompt, a finished day staying finished, settings persistence, keyboard-only play, menus hidden during prompts, and server-error recovery.

The browser tests block Google Fonts (they run offline), so they exercise the fallback fonts.

## Not done yet

- **Content.** Six prompts, none verified; see “Launch checklist.” Production serves nothing until at least five verified prompts from different families exist.
- **A schedule generator** to pre-fill `schedule.yaml` within the cooldown is not written; days are scheduled by hand or by the fallback.
- **Rate limiting** on the API.
- **Open Graph image.** `index.html` references `/og.png`, which doesn’t exist yet.

## Launch checklist

1. Write and verify prompts: at least 30 answers each, every answer sourced, a named reviewer. One climb needs 5 prompts from 5 families; 30 days without repeats needs about 150.
2. Today’s drafts: LIFE-0001 and UV-0001 are sourced and need review. TRAD-0001 needs one more answer and three Wikipedia-only items checked. PEOP-0001 needs Dartmouth sources for many class years. WORD-0001 needs a dictionary check. OUT-0001 is too small to schedule.
3. Pick a launch date and set `launch:` in `content/schedule.yaml`.
4. `npm run content:lint -- --production` with no errors.
5. Set `DARTILLION_SECRET` and deploy; play a climb on the live site on a phone.
6. Add `/og.png`.
