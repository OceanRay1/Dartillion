# Trail-sign redesign

The game now feels like climbing Moosilauke at night: a tall mountain the
camera scrolls up, wooden trail-sign UI, and a sky that turns to a Sunrike
dawn as you gain elevation. Game rules, scoring, the server protocol and
climb timing are unchanged.

## What changed for players

- **Title screen.** The camera starts on the moonlit summit behind a big
  trailhead sign. Start shrinks the sign into the top-left plaque while the
  camera pans down to the Lodj and the prompt sign drops in.
- **Prompt sign.** Centered, hanging on ropes. A short hint sits under the
  prompt and taps open to the full rules. The timer is a full-width bar along
  the sign's bottom edge, with big seconds that turn red at five. Typing
  knocks the sign; a miss swings it and pops a "Nope." tag with a roast.
- **Climb and reveal.** Tier lines show where each tier would have landed.
  The moose walks up; a parchment register tag drops in with a pixel icon per
  tier, an ink stamp, gain pills and a reveal line. Cards sit square on the
  pixel grid (no rotation).
- **The mountain.** Cel-shaded with no dithering, lit from the west, in five
  zones (Lodj woods, spruce-fir, krummholz, the ridge, the summit cone). The
  upper mountain is lopsided and craggy, with rock tors, wind-bent trees,
  snow patches, cairns above treeline and a 4802 summit sign. Hikers with
  headlamps, a coach bus, geese, a gray jay and ravens move through it.
- **HUD.** Numbered trail blazes for progress, zone markers on the left
  (bright text on dark pills; the current zone stays pinned), and a slim
  elevation rail on the right. The marquee is gone.
- **Sound** stays on by default; new sounds for typing, the sign landing,
  zones, tier lines and the stamp.

## Content: hints and roasts

Two optional fields in each prompt YAML, above the harvest marker so
`content:populate` never overwrites them:

```yaml
hint: "Dining halls, cafés and restaurants in Hanover."   # eight words at most
roasts:                                                     # answer id: line
  foco: "You named the place you already ate at three times today."
```

- `hint` ships in `/api/today`. All 77 prompts have one. Lint warns when a
  hint is missing or longer than eight words.
- `roasts` stay in the server bank and come back only with a matching
  accepted answer, so answers never reach the browser bundle. Lint errors on
  a roast keyed to an answer that doesn't exist.
- Answers without a roast get a tier line from `web/src/copy.ts`, picked by
  a stable hash so the same answer always gets the same line. Misses naming a
  rival school get their own line.
- Roast the player, never a community: cultural events (Powwow, Holi, Diwali,
  Lunar New Year) deliberately have no roast.

## Fixes found along the way

- **Summit cap.** Tier lines use the engine's capped `elevationFt()`, and
  tiers that would pass the top merge into one "Summit" line, so nothing
  reads above 4,802 ft. Covered by `tests/climb-ui.test.ts`.
- **Invisible Next button.** It was clickable before it appeared. It now
  shows at half strength during the climb and full strength once the tag
  lands; pressing Enter early still skips, as before.
- **Leaving screens.** A screen fading out could still be found by id or
  phase. Leaving screens now give those up, and the live screen is inserted
  first.
- Typo in the out-of-tries message ("its" → "it’s").

## Where things live

| Area | Files |
|---|---|
| Scene | `web/src/scene/palette.ts`, `sprites.ts`, `world.ts`, `scene.ts` (replaces `terrain.ts`) |
| Screens | `web/src/screens/trailhead.ts`, `prompt.ts`, `stamp.ts`; `web/src/ui/tier-icons.ts` |
| HUD | `web/src/shell.ts`, `altimeter.ts`, `zone-rail.ts`; zones in `landmarks.ts` |
| Copy and sound | `web/src/copy.ts`, `audio.ts`, `effects.ts` |
| Styles | `web/styles/game.css` (new), `components.css` (rewritten), `screens.css` (summit, sheets, reveal only) |
| Content pipeline | `src/content/schema.ts`, `compile.ts`, `lint.ts`; `src/validate/bank.ts`; `server/protocol.ts`, `handlers.ts` |
| Tests | `tests/climb-ui.test.ts` (new); a server test for hints and roasts; e2e test 12 now checks the sign and timer stay on screen |

## Test status

- `npm run lint`: 0 errors, 480 warnings (unchanged).
- Unit tests: 208 pass. Two failures were already present before this work
  and are unrelated: a 62-character answer in LIFE-0014 exceeds the
  60-character input limit, and the import test expects LIFE-0013 and
  LIFE-0014 not to exist yet.
- `npm run test:e2e`: 12 of 12 pass. Because those two unit tests fail,
  `npm run check` stops before its build step; run `npm run build` directly.
