# Adding prompts

Prompts are cheap to add because sources are shared. `content/harvest-library.yaml`
holds 200+ ready-made harvest rules: Wikidata queries, Wikipedia categories and
lists, OpenStreetMap, and Dartmouth pages. A new prompt usually just picks a few.

## 1. Find sources

    npm run content:library                     # everything, by topic
    npm run content:library -- --search lake    # just matching ones

Or read `docs/source-library.md`. **Trusted** sources add answers on their own.
The rest only confirm answers in your `seed:` list or a second website.

## Batch import: AI-written seed lists

For clubs, a cappella groups, classes and traditions, where Wikipedia has no page
to harvest, have an AI draft the whole prompt and let the pipeline check it.

1. Paste the AI's YAML into `content/inbox.yaml` (format: `content/inbox.example.yaml`).
2. Preview: `npm run content:import -- --dry`
   Shows the IDs it will use, how many answers each prompt ends up with, which
   nicknames it will merge, and anything it had to drop. Nothing is written.
3. Run it: `npm run content:import`
   For every item it creates `content/prompts/<ID>.yaml` (with `curated: true`),
   merges new nicknames into `content/aliases.yaml` (no duplicates; it tells you how
   many were new), runs populate, runs lint, and prints a summary.

Safe to run twice: a prompt whose text is already in the game is skipped, and
nicknames already in `aliases.yaml` aren't added again. A nickname group that would
join two existing groups is refused, not merged silently.

What it checks for you: duplicate seeds, a not-answer that is really an answer, a
Lone Pine candidate that isn't in the seed list, and (via lint) alias collisions,
words from the question that would match by accident, and pool size. A not-answer
that is just a word from the question ("orchestra") is dropped, since the game rejects
those anyway.

**`curated: true`** (or `harvest: []`) means "this seed list is the source". Lint then
skips the `seed-unbacked` warning for it. Every other check still runs. It's the default
for imported prompts; it's off when an item lists `use:` sources.

Seeds the AI invents are the one risk: a seed is accepted without a second source.
Skim `content:list` and spot-check the answers before scheduling.

Give the AI this (add your prompts at the end), then paste its output into `content/inbox.yaml`:

````text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game.

Output ONLY a YAML list, with NO commentary and NO code fences. Use exactly this shape for each item:

- text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- text: the prompt exactly as given, in double quotes, with no backticks.
- family: one of place, trad, life, out, people, history, athletics, hanover, word.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed. Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly. Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.

Prompts for this batch:
1. family: life, text: "Name a Dartmouth a cappella group"
````

The `aliases:` field is optional and means *campus-wide* nicknames (it feeds `content/aliases.yaml`).
Per-prompt nicknames belong in `seed` after the " | ". Both shapes are in `content/inbox.example.yaml`.

### Adding answers to existing prompts

Give an inbox item the prompt's `id:` and the importer **adds to that prompt** instead of
creating one: existing answers keep their names and order, the AI's new answers are
appended (an AI spelling of an existing answer just adds a nickname), new not-answers are
merged, a hand-picked Lone Pine is kept, and the prompt is repopulated and linted. Items
without `id:` create new prompts, as before. Nothing changes when there is nothing new.

`docs/AI-REFRESH.md` has every existing prompt, with its id, in ready-to-send batches.

## Listing prompts

    npm run content:list                  prompts that haven't been played (played ones are hidden)
    npm run content:list -- --all         everything
    npm run content:list -- --upcoming    scheduled for today or later
    npm run content:list -- --drafts      status draft only
    npm run content:list -- --today 2027-01-10   see it as of another day

"Played" means every day the prompt is on `schedule.yaml` is before today. No files move.

## 0. The hands-off way

    npm run content:new -- --family life --text "Name a Dartmouth a cappella group"
    npm run content:populate -- LIFE-0013

`content:new` finds sources from the prompt text on its own
(`scripts/harvest/discover.ts`), and writes each into `harvest:` with a
`found:` note saying why:

1. Shared library entries whose topics share the prompt's words. A source
   must match every distinctive word ("senator" keeps the senators query,
   not every alum), and entries whose cached copy is known to be empty are
   skipped.
2. A Wikipedia search for "Dartmouth <topic>": a category naming both
   Dartmouth and the topic, or an intersection of a topic category and a
   Dartmouth category (`intersect:`), e.g. Collegiate a cappella groups ∩
   Dartmouth College student organizations.

Add `--use <id>` to force a source, `--no-discover` to skip it, `--offline`
to use only the cache. A fresh prompt with no harvest, seed or answers
discovers on `content:populate` too (or any empty harvest with `--discover`).

Campus nicknames (FoCo, the Hop, the Lodj, Mass Hall, …) live in
`content/aliases.yaml` and apply to every prompt automatically, except where
another answer has that name, two answers claim it, it's a not-answer, or the
prompt is about names themselves (former names, "named after", acronyms).
Set `campusAliases: true|false` on a prompt to override.

Official `*.dartmouth.edu` pages are trusted when the rule cuts out part of
the page (`between` or `pattern`); menus are dropped either way. Set
`trusted: true` (or `trust:`) to trust any source.

## 1b. Start from the command line

    npm run content:new -- --family life --text "Name a Dartmouth a cappella group" --use cat-acappella,page-student-orgs

`--use` writes the `harvest:` lines for you and copies any missing citations
into `content/sources.yaml` (marked "Added automatically": check the title and
reliability). The same happens on `content:populate` and `content:promote`
(not on `--dry`, which only reports).

## 2. Write the idea

Put it in `content/ideas/<ID>.yaml`. Ideas aren't in the game or the lint, so
a half-finished one can't break anything.

```yaml
id: OUT-0150
text: "Name a waterfall within an hour of Hanover"
family: out
shape: recall
slots: [4]
status: draft
lonePine: auto
seed: []                      # optional: most common first; sets rarity
harvest:
  - { use: wd-uv-waterfalls }
  - { use: wd-uv-rivers, keep: "Falls|Cascade" }   # override any field
answers: []
```

If a prompt has only untrusted sources (pages, `links`), it needs a seed list,
or it will come up empty.

## 3. Try it, then promote it

    npm run content:promote -- OUT-0150 --dry   # what it would get, nothing moved
    npm run content:promote -- OUT-0150         # fill it and move it into the game if it passes

Look at the answers it accepted, and at `reports/review/OUT-0150.md`: names
found on only one website that weren't accepted. Add real ones with
`npm run content:add -- OUT-0150 "Name"`.

Every night the workflow dry-runs all ideas and lists the ready ones in the run summary.

## Other names for each answer

Library sources also collect other names automatically: Wikipedia redirects
("The Aires" → Dartmouth Aires) and Wikidata alternative labels. They are
cached in `content/harvest-cache/*.aliases.json`, so `--offline` reuses them.
Noisy ones are dropped (over 50 characters, odd punctuation, years, lists),
a trailing "(group)" is stripped, and a name that is also another answer's name,
or that two answers both claim, is left out. Turn it off for one source with
`aliases: false`. Rules written inline in a prompt stay off unless you add
`aliases: true`, or run `npm run content:populate -- <ID> --aliases` to try it.

## Seed check

`npm run content:lint` warns (`seed-unbacked`) when seed answers aren't backed
by any harvested source. Confirm each one against a real page and cite it, or
remove it. It warns once per prompt and never blocks anything.

## 4. A new source, when nothing fits

Add an entry to `content/harvest-library.yaml` (with `about:` and `topics:`) and
a citation with the same id in `content/sources.yaml`. Then check it:

    npm run content:library -- --check <id>

Run `npm run content:library -- --check` now and then to find sources that
broke or went empty (`reports/library-check.md`).

## Using an LLM to write ideas

Paste this, plus `docs/source-library.md`:

> Write Dartillion prompt ideas as YAML files, in the format of the example.
> Use only `use:` ids from the attached source library; don't invent sources
> or URLs. Prefer trusted sources. If you add a seed list, include only
> answers you are certain are real, most common first. One file per prompt.
> IDs: <PREFIX>-<4 digits>, unused.

Then dry-run promote the batch and keep what works.
