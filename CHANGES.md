# Changes: answer pipeline, nightly run, histogram

## Answer gathering (scripts/harvest/)
- Evidence rule. A harvested name counts only if it is a seed answer, comes
  from a trusted list source, or two different websites list it. Trusted list
  sources are sparql, category, dictionary, Wikipedia `cells`/`bullets`/`table`,
  or any source marked `trust: true`. Two pages of the same site don't count
  as two websites.
- Names that don't qualify go to `reports/review/<ID>.md`. Add a real one with
  `npm run content:add -- <ID> "Name"`.
- The Lone Pine is always a seed answer (preferring one a source confirms), or
  your hand-written pick. Give it a real fact with `lonePineFact: "…"` above
  the marker line.
- Junk filter: emails, URLs, media controls ("Skip Ad"), headlines,
  year-prefixed items, site furniture.
- Canonical names display in sentence case ("Ice hockey"). No more "tenni" plurals.
- A live page that shrinks below 25% of its cached size keeps the cache, with a warning.
- New `pick: table` reads every cell of a table.
- Retuned sources: ATH-0001 (Wikipedia varsity table and sport headings),
  LIFE-0002 (the A–Z majors list only), UV-0002 (OSM streets trusted).
- Populate prints why a prompt is draft ("draft because: …") and how many
  names were left out.

## Matching
- "w lebanon" no longer matches Lebanon (a sorted-word typo check bypassed the
  first-letter rule).
- Leading-words matches use canonical names only ("collis" isn't Colly P via
  its alias "collis pasta").
- protocol.ts: `confirm` on AnswerRequest, `suggest` on AnswerResponse.

## Nightly workflow (.github/workflows/daily.yml)
- Installs `hunspell-en-us`, which the word puzzles need and GitHub's runner lacks.
- `git pull --rebase --autostash`, so rebuilt `generated/` files can't block the push.
- The run summary lists each prompt's left-out names.
- Added .gitignore (node_modules, dist, test output).

## Summit histogram
- The estimate is a right-skewed (gamma) curve, peaking left of centre with
  a long tail toward the summit. Tier odds are counted per tier, not per
  answer, so huge banks no longer push the curve to the middle.
- Drawn as a smooth area in pine green with a pale sage line, the area below
  your score lit, and a gold "You" marker that matches the elevation ladder.

## Tests
161 unit tests (new: evidence rule, trust defaults, junk filter, curve shape)
and 12 browser tests (now confirm typo fixes and use the new reveal list).

# Shared sources and prompt ideas

- `content/harvest-library.yaml`: 219 shared sources, each with `about:` and
  `topics:`, cited in sources.yaml. Use one in a prompt with
  `harvest: [{ use: <id> }]`, and override any field
  (`{ use: page-osm-uv-amenities, keep: "pizz" }`). They cover:
  - Wikidata queries: alumni by occupation, senators, Olympians, Nobel
    laureates, faculty, and Upper Valley mountains, waters, bridges,
    museums, towns and historic places.
  - Wikipedia categories and list tables.
  - OpenStreetMap lists of Upper Valley food, shops, trails and campus buildings.
  - Dartmouth pages.
- Fame signal: Wikidata queries return how many Wikipedia languages cover each
  answer. A prompt without seeds uses that for rarity and for its Lone Pine,
  so famous answers are common and obscure ones are deep.
- `content/ideas/`: 171 prompt ideas built on the library, outside the game
  and the lint. 25 of them need a seed list and are marked in the file.
- `npm run content:promote -- <ID>|--all [--dry]` fills an idea and moves it
  into content/prompts/ only if it passes.
- `npm run content:library [-- --search x | --markdown | --check]` lists,
  documents and live-checks sources (report: reports/library-check.md).
- The nightly workflow dry-runs every idea and lists the ready ones in its summary.
- Docs: docs/ADDING-PROMPTS.md (how, plus an LLM template) and docs/source-library.md.
- None of the new sources could be fetched here (no internet). Run
  `npm run content:library -- --check` once to see which work.

# Batch 1: auto-citations, aliases, seed check

- Auto-citations: any harvest source missing from sources.yaml gets an entry
  (from the library entry's own `citation:`, else worked out from the rule),
  on `content:new --use`, `content:populate` and `content:promote` (not on `--dry`).
- `content:new --use a,b` writes the harvest lines from the shared library.
- Aliases: Wikipedia redirects (rdlimit=50, namespace 0, disambiguation pages
  skipped) and Wikidata altLabels, cached as `<key>.aliases.json` in harvest-cache/.
  On by default for library sources, off for inline rules (`aliases: true` to
  turn on; `populate --aliases` to try). Cleaned and collision-checked before use.
- Lint: `seed-unbacked` warning, once per prompt, for seed answers no other source backs up.
- Existing prompts are unchanged: a full repopulate gives identical YAML.
