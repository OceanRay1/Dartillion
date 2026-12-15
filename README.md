# Dartillion

A daily Dartmouth rare-answer game. Five open prompts, 25 seconds each, and the rarer your valid answer, the higher you climb Mount Moosilauke. A perfect day lands on the 4,802-foot summit.

This repo is at **Milestone 1: the game engine and content pipeline**. There is no UI yet. Everything here is pure TypeScript that the Next.js app (Milestone 3–4) will import.

## Quick start

```sh
npm install
npm run check          # typecheck + tests + content build
npm run play           # play today's climb in the terminal
npm run play -- --date 2027-01-04 --answers "flitz|polar plunge|dr suess|orange|muesli"
```

Requires Node 20.11 or later.

## Scripts

| Script | What it does |
|---|---|
| `npm test` | Unit and content tests (`node:test`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run content:lint` | Lint all content; `-- --production` applies launch rules |
| `npm run content:build` | Lint, then write `generated/public-catalog.json` and `generated/answer-bank.server.json` |
| `npm run content:report` | Write `reports/tier-report.md`, the per-answer rarity rationale |
| `npm run play` | Terminal climb on the real engine and content |

## Layout

```
src/
  engine/     config, tiers and climb ranks, scoring, share text, the state machine
  answers/    normalization, edit distance, match index and matcher
  rarity/     the launch-time signal rubric; offline empirical retiering
  schedule/   Eastern-time date keys, daily resets, challenge selection
  validate/   bundle types, checkAnswer, the summit reveal, timing checks
  content/    Node-only build code: schema, loader, lint, compiler
content/
  prompts/    one YAML file per prompt
  sources.yaml
  schedule.yaml
scripts/      lint, build, report, play
tests/
docs/         CONTENT_GUIDE.md (how to write prompts), ENGINE.md (how it works)
```

Everything under `src/` except `src/content/` is free of Node APIs, so it runs in the browser, on the server, or at the edge. `src/index.ts` re-exports it.

## The two bundles

`content:build` produces:

- **`public-catalog.json`**: prompt IDs, text and scope notes. Safe to ship to browsers.
- **`answer-bank.server.json`**: the match index, each answer's canonical name and tier, and pre-chosen reveal samples. Import it only from server code (in Next.js, behind `import 'server-only'`).

Signals, sources and editorial notes never leave the repo. Answer counts are never in either bundle.

## Content status today

| Prompt | Status | Answers | Notes |
|---|---|--:|---|
| LIFE-0001 Dartmouth slang | sourced | 36 | Needs a human review to become verified |
| UV-0001 Upper Valley towns | sourced | 43 | One answer (Etna) needs a town source |
| TRAD-0001 Winter Carnival | draft | 29 | One short of the pool gate; three Wikipedia-only answers |
| PEOP-0001 Notable people | draft | 25 | Many answers need Dartmouth-sourced class years |
| WORD-0001 MOOSILAUKE words | draft | 35 | Every word needs a dictionary check |
| OUT-0001 Moosilauke places | draft | 10 | Fails the pool gate on purpose; fold into a wider prompt |

Production builds refuse to schedule anything that isn't `verified`. Dev builds warn.

## Settled design

The full blueprint, including tier names, the rubric, category strategy and the Night Climb visual spec, is the published blueprint page. The numbers that matter live in `src/engine/config.ts` and `src/engine/tiers.ts`, and nowhere else.
