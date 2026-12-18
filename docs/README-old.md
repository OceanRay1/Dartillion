> Archived README from before the batch-import and discovery work. It describes the older AI judge and autopilot setup and some numbers that are out of date. The current guide is ../README.md.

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
| `npm run content:letters -- WORD-0001` | Adds every dictionary word that fits a wordplay prompt’s letters (Hunspell `en_US`; `--dict` for another list, `--dry` to preview) |
| `npm run content:populate` | Fill answer banks from each prompt’s sources (see “Answer banks”) |
| `npm run content:new` | Scaffold a new prompt |
| `npm run content:add` | Add an answer someone typed, then repopulate |
| `npm run content:misses` | Most common rejected guesses from the live log |
| `npm run content:scrape` | Wikipedia alumni import for PEOP-0001 |
| `npm run play` | Terminal version of the game on the real engine |
| `npm run daily` | The nightly autopilot (normally run by GitHub Actions; see below) |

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
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Answer counts, plus the AI judge’s saved verdicts. Needed in production for the judge to remember verdicts across server instances. |
| `ANTHROPIC_API_KEY` | Turns on the AI judge (live) and the nightly research. Without it, only the curated bank is used. |
| `DARTILLION_MIN_STATUS` | Lowest prompt status the server serves: `verified` (default), `sourced` or `draft`. The autopilot setup uses `sourced`. |
| `DARTILLION_JUDGE_MODEL` | Live judge model (default `claude-haiku-5-5`) |
| `DARTILLION_RESEARCH_MODEL` | Nightly research model (default `claude-sonnet-5-5`) |
| `DARTILLION_JUDGE_TIMEOUT_MS` | Give up on a live judgment after this long (default 6000); the answer is then a miss and can be judged again later |
| `DARTILLION_JUDGE=off` | Disable the judge even with a key |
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

## The summit screen

After the last prompt the server sends, along with the reveal:

- **Today's distribution.** It starts as a bell curve estimated from how common the day's answers are (`server/distribution.ts`), counted as 120 imaginary players. Every finished climb is added once per device, so the curve moves toward how people really play. With the Upstash variables set, real climbs are shared across server instances; without them, each instance counts its own.
- **Each prompt's answer bank,** grouped by tier with counts, so players can tap a prompt and see what else would have counted. Answers kept out of reveals are counted but not listed.

## Answer banks: one command, no AI, no keys

Every prompt says where its answers live, and one command fills them in:

```sh
npm run content:populate -- --all          # every prompt (live sources, refreshes the cache)
npm run content:populate -- LIFE-0001      # one prompt
npm run content:populate -- --all --offline  # cache only, no network
```

Sources a prompt can use (all public and keyless), set in its `harvest:` list:

| kind | reads | example |
|---|---|---|
| `wikipedia` | an article, optionally just some sections; `pick` = links, bullets, cells (table rows), headings or bold | `{ source: wiki-rivers-nh, kind: wikipedia, page: "List of rivers of New Hampshire", pick: links }` |
| `category` | a Wikipedia category (with subcategories via `depth`) | `{ source: wiki-cat-dartmouth-buildings, kind: category, category: "Dartmouth College buildings", depth: 1 }` |
| `sparql` | a Wikidata query returning `?label` | lakes within 40 km of Hanover |
| `page` | any web page (Dartmouth sites, The Dartmouth, OpenStreetMap); `between: [start, end]` limits it to part of the page | the admissions glossary, `pick: bold` |
| `dictionary` | Hunspell words, by `letters`, `contains`, `startsWith` or `endsWith` | words containing GREEN |

Plus `seed:`, a short starter list, most common first. A seed can carry nicknames: `"Economics | econ | ec"`.

What the command does for every prompt:
- **Cleans names** and drops page boilerplate (“Skip to main content”, “Read more”).
- **Adds the spellings people type:** “the” dropped, Mt./Mount, St./Saint, &/and, singular and plural, “Murphy’s” for “Murphy’s on the Green”, acronyms in parentheses, plus per-prompt `aliasRules` (drop “ Hall”, drop “Dartmouth ”, people’s nicknames).
- **Merges the same answer across sources**, ignoring case and plurals. A short form two answers share goes to the more common one.
- **Sets rarity from evidence:** seed position plus how many independent sources list it.
- **Picks the Lone Pine** from a deep, well-sourced answer.
- **Never accepts** the prompt’s `notAnswers` or anything in `content/blocklist.txt`.
- **Marks the prompt `sourced`** only if every content rule passes; otherwise `draft`.

Everything above the marker line in a prompt’s YAML is hand-written and kept; everything below is regenerated on each run. Every fetched source is cached in `content/harvest-cache/`, so reruns work offline and a site that’s down falls back to its cached copy. The run prints how many names each source gave, so a source that returns nothing (or junk) is easy to spot and fix.

### Adding a prompt

```sh
npm run content:new -- --family place --text "Name a dining hall at Dartmouth" --slots 1,2
# edit content/prompts/PLACE-00NN.yaml: add seed (most common first) and harvest sources,
# and give each new source an entry in content/sources.yaml
npm run content:populate -- PLACE-00NN
npm run content:lint
npm run dev     # then open /?date=YYYY-MM-DD for a day that uses it
```

### When a valid answer is rejected

```sh
npm run content:misses                      # most common rejected guesses (needs the Upstash vars)
npm run content:add -- LIFE-0001 "woccom"   # adds it to the seed list and repopulates
```

Better still, find a source that lists it and add that source to the prompt’s `harvest`; then everything else on that page comes in too.

### Statuses and what the live site serves

`sourced` needs a verified Lone Pine, meaning one backed by a non-Wikipedia source. Prompts built only from Wikipedia, Wikidata or the starter list stay `draft` even when their answers are fine. For a for-fun launch, set `DARTILLION_MIN_STATUS=draft` in Vercel so every scheduled day is served as planned, and check it with `npx tsx scripts/lint-content.ts --production --allow-drafts`. With the default (`verified`) or `sourced`, days using draft prompts quietly fall back to automatic selection from the few prompts that qualify.

### The nightly refresh

`.github/workflows/daily.yml` runs `content:populate --all` every night, then the tier report, the production content lint (drafts allowed), the strict lint, all tests and a build, and commits `content/` if anything changed. Vercel redeploys on the push. It needs no secrets.

### Wikipedia alumni import

`npm run content:scrape` (older, people-only) imports the Wikipedia alumni list and Wikidata into PEOP-0001; `scripts/data/wikipedia-alumni-2026-12-15.tsv` is a saved copy.

## Optional: AI judge (off unless you add an API key)

Like Krillion, three layers:

1. **Curated bank.** Each prompt’s YAML lists answers with sources and rarity signals. Matching is instant: spelling, punctuation and word order don’t matter, and small typos are forgiven (never in the first letter, so “W Lebanon” isn’t read as “Lebanon”).
2. **AI judge for anything else.** A miss goes to Claude with the prompt, its scope note and examples. Claude decides if the answer truly fits and picks rarity *signals*; the same rubric as the curated bank turns them into a tier. It can’t award a Lone Pine. If Claude recognizes a spelling of a curated answer, the curated answer and its tier are used. Code: `server/ai/judge.ts`.
3. **Saved verdicts.** Every verdict, yes or no, is stored (Upstash in production, `data/judgments.json` locally), so the same guess gets the identical result and score for everyone, and no guess is judged twice. Different spellings of one new answer share its first tier.

The player sees “New one? Checking it…” if the judge takes more than a moment. The clock holds for up to 8 seconds for an answer submitted in time, and server-side timing is checked when the answer arrives, so judging time is never charged as lateness.

## Optional: AI autopilot (not used by the nightly workflow)

`.github/workflows/daily.yml` runs `npm run daily` every night at about 4 am Hanover time:

1. **Verify what players taught the judge.** Each new answer the judge accepted is re-checked by Claude *with web search*. Confirmed answers are written into the prompt’s YAML with the source URL found (and the spellings players used as aliases); unconfirmed ones are revoked, so they stop scoring.
2. **Keep a week scheduled.** It fills `content/schedule.yaml` for the next 7 days from prompts that haven’t run in 180 days, one per slot, five different families.
3. **Research new prompts when the pool runs low.** For each slot it can’t fill, Claude researches a new category with web search and returns 30+ answers, each with a source page. A draft is kept only if it passes every content rule; otherwise it’s discarded.
4. **Check and commit.** Tier report, production content lint, strict lint, all unit tests and a production build must pass; then it commits `content/` and `reports/`. Vercel redeploys on the push.

Everything it adds is marked `sourced` (AI-researched, with sources) or `needs_check`, never `verified`; a person can review any of it later in git.

### One-time setup

1. Push the repo to GitHub and import it in Vercel (framework preset “Other”).
2. Create a free Upstash Redis database.
3. In Vercel, set `DARTILLION_SECRET` and `DARTILLION_MIN_STATUS=draft` (and optionally the Upstash vars, for `content:misses`). No API key is needed.
4. In GitHub, allow Actions to write (Settings → Actions → Workflow permissions → Read and write). No secrets are needed.
5. Run the workflow once by hand (Actions → Daily content → Run workflow) and check its commit.

After that nothing needs doing day to day.

## After each answer

The camera zooms in and follows the moose up the switchbacks, the stamp card counts the elevation gained in steps, and the altimeter names the landmark you passed. Landmarks sit at the climb-rank thresholds plus a few jokes in between (`web/src/landmarks.ts`); only the summit height is a real-world fact.

## Friend challenges

Shared results end with a link like `/?vs=2113&c=14`. Opening it shows “A friend reached 2,113 ft on today’s climb,” and the summit compares your result. Links for another day’s climb are ignored. The value is only a number in the URL, so it can be edited; it’s for fun, not a leaderboard.

## Scoring

Each accepted answer has a tier: Prospie 10, Tour Guide 15, Trippee 30, UGA 60, Croo 85, Lone Pine 100. A timeout scores 0. Elevation is `round(total / 500 × 4,802)` feet; climb ranks run from Lodj Lounger to Summit. Tiers are estimated from documented signals (see `docs/CONTENT_GUIDE.md`), and the numbers live only in `src/engine/config.ts` and `src/engine/tiers.ts`.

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

- `npm test`: 158 tests, including `tests/harvest.test.ts` (the populate pipeline end to end, with caching and the offline fallback) and including `tests/answer-coverage.test.ts`, which plays the checker like a person: real answers, typos and nicknames that must be accepted and read correctly, famous non-alumni that must be rejected, and 3,000 random strings that must almost never score. Engine and content rules, server handlers with a fake clock, the client controller played against the real handlers (double submits, answers in flight at the deadline, network failures, refresh and resume), storage and streaks.
- `npm run test:e2e`: 12 browser tests on phone (390×844) and desktop (1440×900). Full climb with misses and typo correction, AI-judged answers (offline fixture judge) and their stored scores, the marquee on short laptop screens, the post-answer climb (counter, landmark, altimeter), sharing (copied text and a 1080×1350 PNG), friend challenge links, refresh mid-prompt, a finished day staying finished, settings persistence, keyboard-only play, menus hidden during prompts, and server-error recovery.

The browser tests block Google Fonts (they run offline), so they exercise the fallback fonts. They use a fixture judge (`tests/e2e/judge-fixture.json`, via `DARTILLION_FAKE_JUDGE`); the real Anthropic calls are covered by unit tests with a fake `fetch`, and haven’t been run against the live API from this repo’s build environment.

## Not done yet

- **Content.** Six prompts; five are `sourced`, none human-`verified`. The people prompt has about 810 answers after the Wikipedia import. With `DARTILLION_MIN_STATUS=sourced` and the autopilot, the site fills itself; without them, production serves nothing until five verified prompts exist.
- **A schedule generator** to pre-fill `schedule.yaml` within the cooldown is not written; days are scheduled by hand or by the fallback.
- **Rate limiting** is per prompt (40 guesses) and per server instance only; there’s no IP-level or cross-instance limit.
- **Open Graph image.** `index.html` references `/og.png`, which doesn’t exist yet.

## Launch checklist

1. Write and verify prompts: at least 30 answers each, every answer sourced, a named reviewer. One climb needs 5 prompts from 5 families; 30 days without repeats needs about 150.
2. Today’s prompts: LIFE-0001 (42 answers), UV-0001 (44), PEOP-0001 (52), TRAD-0001 (30) and WORD-0001 (162) are `sourced`; OUT-0001 is a draft too small to schedule. Human review is optional with the autopilot setup, recommended before a big launch.
3. Pick a launch date and set `launch:` in `content/schedule.yaml`.
4. `npm run content:lint -- --production` with no errors.
5. Set `DARTILLION_SECRET` and deploy; play a climb on the live site on a phone.
6. Add `/og.png`.
