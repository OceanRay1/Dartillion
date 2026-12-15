# Writing Dartillion prompts

Question quality makes or breaks the game. This guide is the editorial contract the build enforces.

## What a prompt is

An open category with many valid answers: “Name a piece of Dartmouth slang.” Players type one answer. Any valid answer scores; rarer answers score more. A prompt is never a single-answer trivia question.

## The gates

A prompt can be scheduled only when it passes all of these. The build checks the ones marked ✓.

1. ✓ **Pool size:** at least 30 answers. Aim for 40+.
2. ✓ **Distribution:** at least 1 Prospie (everyone needs a way in), 2 Trippee, and 3 UGA or Croo besides the Lone Pine.
3. **Defensible:** a source, not taste, settles whether an answer counts. Use the scope note to close the edges.
4. **Stable:** the set won’t change month to month. No restaurants or businesses.
5. **Fun:** the distance between the obvious and the deep answers should be funny or surprising.

## Statuses

| Status | Meaning | Build rules |
|---|---|---|
| `draft` | Being researched | Most rules are warnings |
| `sourced` | Every answer has a source; nothing disputed; 30+ answers | Pool, source and Lone Pine rules are errors |
| `verified` | A named reviewer checked every answer | Every answer `verified`; distribution rules are errors; schedulable in production |
| `retired` | Kept for history | Skipped |

## Every answer documents two things

**Why it’s valid:** `sources`, IDs from `content/sources.yaml`. An answer marked `verification: verified` needs at least one source that isn’t a wiki or list site. Class years and dates come only from Dartmouth or student-press sources.

**Why it has its tier:** `signals`, from the rubric. The build computes the tier from them; you never type a tier directly.

```yaml
- id: flitz
  canonical: flitz
  aliases: [flirty blitz, flitzes]
  sources: [d-2017-dictionary, adm-ballard-terminology]
  signals: [campus_famous, glossary, fun_fact]
  note: The term every guide leads with when showing off Dartmouth slang.
```

## The rubric

| Signal | Weight | Use when |
|---|--:|---|
| `everyday` | +4 | A typical undergrad encounters it every week |
| `signature` | +4 | It’s the defining example of the category |
| `famous_outside` | +4 | Widely known outside Dartmouth |
| `orientation` | +3 | Actively taught on Trips or at orientation |
| `admissions` | +3 | Featured prominently in material for prospective students |
| `campus_famous` | +2 | Most current students would recognize it |
| `known_outside` | +2 | Recognizable outside Dartmouth to people who follow the field |
| `glossary` | +1 | In a student guide, orientation glossary or folklore collection |
| `media_staple` | +1 | In most press coverage of the topic |
| `dictionary` | +3 | Added mechanically by `content:letters`; holds a word at Trippee until frequency data exists |
| `regional` | +1 | Known around the Upper Valley or New Hampshire |
| `fun_fact` | 0 | Usually presented as surprising trivia (the Tour Guide trap) |
| `niche` | −1 | Attested, but known by a minority |
| `subculture` | −2 | Known mostly inside one group |
| `off_prompt` | −2 | Valid, but not what people think of for this category |
| `hard_to_spot` | −2 | Hard to produce in 25 seconds |
| `dated` | −2 | No longer held, standing or in use |
| `archival` | −3 | Mostly documented in archives or old student press |

Score to tier: `fun_fact` with score ≥ 2 → **Tour Guide**; ≥ 6 → **Prospie**; ≥ 3 → **Trippee**; ≥ 1 → **UGA**; below → **Croo**.

Only pick signals you could defend to a skeptical student. If an estimate still feels wrong, use an override:

```yaml
override: { tier: uga, reason: Every UGA says this, but almost nobody else does. }
```

Overrides move one rung at most and can’t create Tour Guides. The tier report flags them.

## The Lone Pine

One per prompt, set with `lonePine:`. It must estimate as UGA or Croo, be verified and featurable, and carry a `fact` (under 220 characters, sourced). Pick the answer that’s most satisfying to land on, not just the most obscure. It should be findable.

## Matching

Inputs are normalized (case, accents, apostrophes, punctuation, a leading “the”). Then: exact alias, spacing-insensitive, word-order-insensitive, then typo tolerance for 5+ letters.

- Add **aliases** for every real way people write an answer (`food court`, `class of 1953 commons`).
- Mark short or ordinary-word answers **`exactOnly: true`** (`ship`, `'shmenu`).
- Turn **`fuzzy: false`** for wordplay prompts where valid answers sit one letter apart.
- Add **`notAnswers`** for tempting wrong answers that must miss (“Hanover” for the Upper Valley prompt).
- Add **`typoTests`** for real misspellings that must match (`dr suess: geisel`). Pull these from the miss queue after launch.

The build fails on alias collisions, a `notAnswer` that matches, or a typo test that doesn’t.

## Coverage matters more than anything

A rare-answer game lives or dies on accepting real answers. If a player types something true and it misses, the game feels broken. Before review, try 25 answers a real student would type and make sure the true ones are accepted. For wordplay prompts, `npm run content:letters -- <ID>` fills in every dictionary word mechanically.

## Prompts that populate themselves

New prompts use `seed`, `harvest` and `aliasRules` (see README, “Answer banks”) instead of hand-typed answer lists. Write the hand-curated answers you care about above the marker line; `npm run content:populate` regenerates everything below it. Seeds are suggestions from the editors and count as a tertiary source: they make an answer valid, never verified. Verification comes from a harvested non-Wikipedia source.

## What the autopilot writes

The nightly job (README, “The nightly autopilot”) appends answers players taught the AI judge, each with a web source it found and `verification: needs_check`, and adds new prompt files marked `status: sourced` with a header comment saying they were researched automatically. Review them like any other content; to remove one, delete the lines and commit.

## Content policy

- No current students or private individuals.
- Drinking-game and Greek-house slang is accepted when valid but marked `featurable: false`: never a Lone Pine, never in a reveal, never a prompt’s subject.
- Conflicting sources keep a fact out of the reveal until resolved. Record the conflict in the prompt’s `notes`.

## Workflow

1. Copy an existing prompt file to `content/prompts/FAMILY-NNNN.yaml`.
2. Add sources to `content/sources.yaml` as you research.
3. `npm run content:lint` until there are no errors.
4. `npm run content:report` and read your prompt’s table top to bottom. Does the ladder feel right?
5. Play it: `npm run play -- --date <a scheduled date>`.
6. A reviewer adds their name to `reviewers`, flips answers to `verified`, and sets `status: verified`.
