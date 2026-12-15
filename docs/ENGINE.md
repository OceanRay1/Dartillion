# How the engine works

## The climb as a state machine

`src/engine/machine.ts` is a pure reducer. Callers pass the current time in every event; there are no timers inside.

```
trailhead ──START──▶ read_in ──TICK (2 s)──▶ answering ──SUBMIT accepted──▶ stamp ──NEXT──▶ read_in …
                                               │  ▲                        ▲               └──NEXT (last)──▶ summit
                                               │  └─ SUBMIT miss/ambiguous │
                                               └──── TICK at deadline ─────┘ (timeout)
```

- The answer clock starts when read-in **ends**, not when a tick arrives.
- Submits during read-in are ignored; a submit at or after the deadline is a timeout.
- Submits closer than `minSubmitIntervalMs` are ignored.
- `snapshot()` records the prompt on screen; `resume()` turns it into a timeout, so refreshing can’t buy a second look.

## Checking an answer

`checkAnswer(bankPrompt, input)` returns `accepted` (canonical name, tier, points, whether typo tolerance did the matching), `miss`, `ambiguous` or `invalid`. `toVerdict()` converts it for the state machine. It never says anything about answers the player didn’t give.

The API route in Milestone 3 will do, in order: verify the signed start token, `isOnTime()`, rate-limit, `checkAnswer()`, increment the server-side count, and return the result.

## The reveal

`buildReveal(bankPrompt, result)` returns your answer, the Lone Pine with its fact and sources, and up to three rarer examples from samples chosen at build time. No counts, no full answer lists.

## Dates

`dateKeyFor()` turns any instant into the Hanover calendar date. `nextResetAt()` gives the exact UTC instant of the next midnight Eastern, correct across daylight saving. `climbNumber()` counts from the launch date in `content/schedule.yaml`.

## Choosing the day’s prompts

`selectChallenge()` uses the curated schedule when it has the date. Otherwise it picks deterministically (FNV-1a hash of date, slot and prompt ID, never-run prompts first), honoring slots, distinct families and the 180-day rerun cooldown, and relaxing slot then family rules rather than leaving a day blank.

## Rarity after launch

`src/rarity/empirical.ts` is offline-only. Once a prompt has 300+ accepted answers, `proposeRetier()` blends real counts with the rubric’s prior and lists suggested tier changes for an editor. Daily scores never change after the fact.
