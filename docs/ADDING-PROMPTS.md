# Adding prompts

Prompts are cheap to add because sources are shared. `content/harvest-library.yaml`
holds 200+ ready-made harvest rules: Wikidata queries, Wikipedia categories and
lists, OpenStreetMap, and Dartmouth pages. A new prompt usually just picks a few.

## 1. Find sources

    npm run content:library                     # everything, by topic
    npm run content:library -- --search lake    # just matching ones

Or read `docs/source-library.md`. **Trusted** sources add answers on their own.
The rest only confirm answers in your `seed:` list or a second website.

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
