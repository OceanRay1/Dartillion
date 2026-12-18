# Dartillion

A daily Dartmouth trivia game in the style of Krillion. Five "Name a…" prompts, 25 seconds each. Any valid answer scores; rarer answers score more and climb a pixel-art moose up Mount Moosilauke (4,802 ft).

TypeScript, no framework. Content is YAML compiled to JSON at build time. **No AI and no API keys in the content pipeline**: every answer comes from public, keyless sources or a hand-written list.

## Quick start

```sh
npm install
npm run dev        # http://localhost:5173 (serves drafts; ?date=YYYY-MM-DD previews a day)
npm run check      # lint + tests + build
```

Node 20.11+. Browser tests need `npx playwright install chromium`.

## Commands

**Run and test**

| Command | What it does |
|---|---|
| `npm run dev` | Local server plus client watch. Serves draft prompts and honors `?date=`. Restart it after content changes. |
| `npm start` | Production rules (verified prompts only unless `DARTILLION_MIN_STATUS` says otherwise). |
| `npm run play [-- --date D --answers "a\|b\|c"]` | Play a climb in the terminal on the real engine. |
| `npm test` | Unit tests. |
| `npm run test:e2e` | Browser tests (phone and desktop). Slow: give it a few minutes. |
| `npm run lint` | Typecheck plus content lint (errors only). |
| `npm run build` | Compile content to `generated/`, bundle the client to `dist/`. |
| `npm run check` | `lint` + `test` + `build`. |

**Add and change content** (run as `npm run <name>`)

| Command | What it does |
|---|---|
| `content:import [-- file.yaml] [--dry] [--offline]` | Create prompts from an AI-drafted `content/inbox.yaml`; merge nicknames; populate; lint. |
| `content:new -- --family F --text "Name a …"` | Scaffold a prompt and find sources from its text. `--use id,id`, `--no-discover`, `--offline`. |
| `content:populate -- ID …` or `--all` | Fill answer banks from `seed` and `harvest`. `--dry`, `--offline`, `--aliases`, `--discover`. |
| `content:add -- ID "answer"` | Add a valid answer the game rejected to the seed, then repopulate. |
| `content:promote -- ID …` or `--all [--dry]` | Fill an idea from `content/ideas/` and move it into the game if it passes. |
| `content:letters -- WORD-ID` | Add every fitting dictionary word to a letters puzzle. |
| `content:scrape` | Import Wikipedia/Wikidata alumni into PEOP-0001. |
| `content:library [-- --search w \| --check \| --markdown]` | List, search or live-check the shared sources. |

**Check and review**

| Command | What it does |
|---|---|
| `content:lint [-- --production --allow-drafts]` | Full content lint (errors fail; warnings are review flags). |
| `content:list [-- --all \| --upcoming \| --drafts \| --ideas \| --today D]` | Writes `content/prompts-list.txt`: today's climb number, then prompts (played ones hidden, or marked `PLAYED` with `--all`). |
| `content:golden -- ID [--offline]` | Compare a prompt's answers with your own list in `tests/golden/ID.txt`. |
| `content:report` | Writes `reports/tier-report.md` (why each answer has its tier). |
| `content:misses [-- --days 14 --prompt ID]` | Most-rejected live guesses (needs Upstash). |

## Adding a prompt

Pick the path that fits the topic, then review.

1. **Hyper-local (clubs, a cappella, classes, traditions):** ask an AI for a YAML list (the prompt to use is in `docs/ADDING-PROMPTS.md`), paste it into `content/inbox.yaml` (format: `content/inbox.example.yaml`), then `npm run content:import -- --dry`, then again without `--dry`.
2. **Topics Wikipedia, Wikidata or OpenStreetMap can list:** `npm run content:new -- --family life --text "Name a …"`, then `npm run content:populate -- <ID>`. Sources are found from the text; each is written into the file with a `found:` note.
3. **By hand:** write `content/prompts/<ID>.yaml` (cheat sheet below).
4. **More answers for an existing prompt:** the same import, with the prompt's `id:` on the item. `docs/AI-REFRESH.md` has every existing prompt in ready-to-send batches.

Then: read `reports/review/<ID>.md` (names found on one site that weren't accepted; `content:add` the real ones), check `npm run content:list`, run `npm run content:lint`, and put the prompt on `content/schedule.yaml`.

## How it works

```
sources: Wikipedia · Wikidata · OpenStreetMap · Dartmouth pages · dictionary
   │   rules: content/harvest-library.yaml (use: id) or inline in a prompt
   ▼
scripts/harvest/   fetch → cache → extract names → evidence gate → rarity → aliases
   ▼
content/prompts/<ID>.yaml     hand-written part above the marker line, generated answers below
   ▼  npm run build
generated/   server bank + a public catalog with no answers
   ▼
server/handlers.ts: today · start · answer · reveal   ← scripts/serve.ts (local) or api/*.ts (Vercel)
   ▼
web/   canvas scene, prompt, stamp and summit screens
```

| Folder | Holds |
|---|---|
| `src/engine` | Game state, scoring, tiers, elevation |
| `src/answers` | Matcher: case, punctuation, word order, typos, core words, sound-alikes |
| `src/rarity` | Rubric that turns signals into a tier |
| `src/content` | Schema, loader, lint, compile, campus-alias and not-answer logic |
| `src/schedule`, `src/validate` | Hanover-time day keys; answer checking and the reveal |
| `server/`, `api/` | Request handlers; local server and Vercel entry points |
| `web/` | Client (esbuild bundle) |
| `scripts/` | CLI tools; `scripts/harvest/` is the populate pipeline |
| `content/` | Prompts, ideas, sources, library, aliases, schedule, blocklist, `harvest-cache/` |
| `generated/`, `reports/` | Build output and review reports (don't hand-edit) |

**Rules worth remembering**

- **Evidence gate.** A harvested name counts only if it is on the seed list, comes from a trusted list (Wikidata, category, dictionary, Wikipedia table or bullets, official `dartmouth.edu` pages cut out with `between`/`pattern`, or `trust: true`), or two different websites list it. Everything else goes to `reports/review/`.
- **Marker line.** Everything above `# --- Harvested …` in a prompt file is yours and is kept; everything below is rewritten on every populate.
- **Nicknames.** Per prompt: `seed: ["Official name | nickname"]`. Campus-wide: `content/aliases.yaml`, applied to every prompt when the game is built, skipped where they'd clash, and off for prompts about names themselves (`campusAliases: false` to force off).
- **Rejections.** `notAnswers` and words from the question itself (a lazy "dartmouth" or "group") always miss, and never get a second look.
- **Typo fixes.** A guess that needed correcting shows `typed → Canonical`; a second Enter confirms.
- **Lone Pine.** Picked from the seed list. Its reveal fact is `lonePineFact` if you write one, otherwise the first sentence of its Wikipedia article.
- **Tiers and score.** Prospie 10, Tour Guide 15, Trippee 30, UGA 60, Croo 85, Lone Pine 100 (one per prompt). Elevation = points ÷ 500 × 4,802 ft.
- **Privacy.** The reveal never shows how often an individual answer was chosen.
- **Statuses.** `draft` < `sourced` < `verified`. Nothing marks `verified` automatically.

## Prompt file cheat sheet

```yaml
id: LIFE-0013                 # family prefix + number
text: "Name a Dartmouth a cappella group"
scope: "Past or present groups both count."
family: life                  # place trad life out people history athletics hanover word
shape: recall                 # wordplay for word puzzles
slots: [2, 3]                 # which of the day's 5 slots it may fill
status: draft
curated: true                 # a seed list is the source: no "seed-unbacked" warning
lonePine: dartmouth-subtleties   # an answer's slug, or auto
lonePineFact: "One true sentence."   # optional
notAnswers: ["group", "choir"]
campusAliases: false          # optional override for the campus nickname list
seed:                         # most common first; order sets rarity
  - "Dartmouth Aires | Aires | The Aires"
harvest:                      # optional; shared sources by id, any field can be overridden
  - { use: cat-nh-lakes, keep: "Lake", aliases: false }
answers:
  # --- Harvested by `npm run content:populate`. … ---
```

## Configuration

| Variable | Purpose |
|---|---|
| `DARTILLION_SECRET` | HMAC secret for start tokens. **Set in production.** |
| `DARTILLION_MIN_STATUS` | Lowest status served: `verified` (default), `sourced` or `draft`. Most prompts are draft, so production needs `draft` (or `sourced`), or live days fall back to the few eligible prompts. |
| `DARTILLION_ALLOW_UNVERIFIED`, `DARTILLION_ALLOW_DATE_OVERRIDE` | `1` for beta serving and `?date=` previews. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional: shared score histogram and `content:misses`. |
| `PORT` | Local port (default 5173). |

An AI answer judge (`server/ai/`, `ANTHROPIC_API_KEY`) and a nightly autopilot (`npm run daily`) still exist in the repo but are off and unused by the pipeline.

## Nightly workflow

`.github/workflows/daily.yml` runs at 09:00 UTC, when `content/prompts/**`, `sources.yaml`, `blocklist.txt` or `schedule.yaml` change on `main`, and by hand (Actions → Daily content → Run workflow, optionally with prompt IDs). It populates (changed prompts, or all), writes `content/prompts-list.txt` (today's climb number, played prompts marked `PLAYED`; also at the top of the run summary), writes the tier report, runs production lint, strict lint, unit tests, build and browser tests, then commits `content/` and `reports/` only if everything passed. Needs Actions "Read and write" permission.

## Deploying

`vercel.json` builds with `npm run build`, serves `dist/`, and includes `generated/**` in the `api/*.ts` functions. Set `DARTILLION_SECRET` and `DARTILLION_MIN_STATUS`. This setup has not been verified on a live Vercel deploy.

## Maintenance gotchas

- **After content changes** run `npm run build` (it rewrites `generated/`) and restart the dev server.
- **Workflow checks.** Word puzzles read the Hunspell dictionary, so the nightly job must `apt-get install hunspell-en-us`; and its commit step should use `git pull --rebase --autostash`, because the build rewrites `generated/`. Confirm both are in `daily.yml`.
- **Test dates.** Server and browser tests use the hand-scheduled test day in `content/schedule.yaml` (currently 2027-01-08) and read the launch date and miss message from the source. If you move `launch:`, keep a scheduled test day after it.
- **Warnings are normal.** Hundreds of lint warnings are review flags (unverified, thin tiers, near-spelling neighbors). Only errors fail.
- **Don't hand-edit** below the marker line, `generated/`, `reports/` or `content/prompts-list.txt`; change the seed or sources and repopulate.
- **A new source** needs a citation in `content/sources.yaml`; it's added automatically when you use a library source or populate a prompt that lacks one (check the entry it writes).
- **First live run.** Discovery, redirects and Lone Pine facts were tested against fakes. Check the first real `content:new` / `content:populate` output.

## More

`docs/ADDING-PROMPTS.md` (batch import, discovery, aliases, the AI prompt) · `docs/CONTENT_GUIDE.md` · `docs/ENGINE.md` · `docs/source-library.md` (all shared sources; regenerate with `content:library -- --markdown`) · `CHANGES.md` · `docs/README-old.md` (the previous README).
