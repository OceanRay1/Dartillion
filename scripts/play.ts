/**
 * Play a climb in the terminal, on the real engine and real content.
 *
 *   npm run play                          today's climb (falls back to drafts in dev)
 *   npm run play -- --date 2027-01-04     a specific day
 *   npm run play -- --relaxed             +15 seconds per prompt
 *   npm run play -- --answers "blitz|polar plunge|dr suess|orange|muesli"
 *                                         scripted run, no typing (use "-" to time out)
 */
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { compileContent } from '../src/content/compile';
import { GAME_CONFIG, answerWindowMs } from '../src/engine/config';
import { createGame, type GameState } from '../src/engine/machine';
import { shareText, summarize } from '../src/engine/scoring';
import { TIERS } from '../src/engine/tiers';
import { climbNumber, dateKeyFor } from '../src/schedule/dateKey';
import { selectChallenge } from '../src/schedule/select';
import { checkAnswer, toVerdict } from '../src/validate/check';
import { buildReveal } from '../src/validate/reveal';
import { hasErrors, loadAndLint, printIssues } from './_shared';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const relaxed = process.argv.includes('--relaxed');
const scripted = arg('answers')?.split('|');

const { content, issues } = loadAndLint();
if (hasErrors(issues)) {
  printIssues(issues, { quietWarnings: true });
  process.exit(1);
}
const { catalog, bank } = compileContent(content);

const dateKey = arg('date') ?? dateKeyFor(Date.now());
const metas = Object.entries(bank.meta).map(([id, m]) => ({ id, ...m })) as Parameters<typeof selectChallenge>[0]['prompts'];
let selection;
try {
  selection = selectChallenge({ dateKey, schedule: bank.schedule, prompts: metas });
} catch {
  // Dev convenience: with no verified prompts yet, let drafts fill the day.
  selection = selectChallenge({ dateKey, schedule: bank.schedule, prompts: metas, allowedStatuses: ['verified', 'sourced', 'draft'] });
}

const windowMs = answerWindowMs(GAME_CONFIG, relaxed);
const game = createGame({ promptIds: selection.promptIds, readInMs: GAME_CONFIG.readInMs, answerMs: windowMs });
const number = climbNumber(dateKey, bank.launch);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rl = createInterface({ input: stdin, output: stdout });

async function ask(question: string, ms: number): Promise<string | null> {
  if (ms <= 0) return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await rl.question(question, { signal: ac.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

console.log(`\nDARTILLION  Climb #${number}  (${dateKey}, ${selection.source})`);
console.log(`${selection.promptIds.length} prompts, ${windowMs / 1000} seconds each. Rarer answers climb higher.\n`);

let state: GameState = game.reduce(game.initial, { type: 'START', now: Date.now() });
let scriptIndex = 0;

while (state.phase !== 'summit') {
  if (state.phase === 'read_in') {
    const p = catalog.prompts[selection.promptIds[state.index]!]!;
    console.log(`── ${state.index + 1} of ${selection.promptIds.length} ─────────────────────────`);
    console.log(p.text);
    if (p.scope) console.log(`  (${p.scope})`);
    if (!scripted) await sleep(Math.max(0, state.endsAt - Date.now()));
    state = game.reduce(state, { type: 'TICK', now: scripted ? state.endsAt : Date.now() });
    continue;
  }

  if (state.phase === 'answering') {
    const prompt = bank.prompts[selection.promptIds[state.index]!]!;
    let input: string | null;
    let now: number;
    if (scripted) {
      const next = scripted[scriptIndex++] ?? '-';
      input = next === '-' ? null : next;
      now = input === null ? state.deadline : state.startedAt + 3_000;
      console.log(`> ${input ?? '(no answer)'}`);
    } else {
      const left = Math.ceil((state.deadline - Date.now()) / 1000);
      input = await ask(`[${left}s] > `, state.deadline - Date.now());
      now = Date.now();
    }
    if (input === null) {
      state = game.reduce(state, { type: 'TICK', now: Math.max(now, state.deadline) });
      continue;
    }
    const check = checkAnswer(prompt, input);
    if (check.kind === 'miss') console.log('  Not on the list.');
    if (check.kind === 'ambiguous') console.log('  Be more specific.');
    if (check.kind === 'invalid') console.log(check.reason === 'too_long' ? '  That’s too long.' : '');
    state = game.reduce(state, { type: 'SUBMIT', now, verdict: toVerdict(check) });
    if (check.kind === 'accepted' && check.corrected) console.log(`  Read as: ${check.canonical}`);
    if (scripted && state.phase === 'answering' && check.kind !== 'accepted') {
      // Scripted misses end the prompt so the demo keeps moving.
      state = game.reduce(state, { type: 'TICK', now: state.deadline });
    }
    continue;
  }

  if (state.phase === 'stamp') {
    const result = state.results[state.results.length - 1]!;
    if (result.outcome.kind === 'accepted') {
      const tier = TIERS[result.outcome.tier];
      console.log(`  ${tier.glyph} ${tier.label.toUpperCase()}  +${tier.points}   ${tier.stamp}\n`);
    } else {
      console.log(`  · OUT OF TIME   The trail’s still there tomorrow.\n`);
    }
    state = game.reduce(state, { type: 'NEXT', now: Date.now() });
    continue;
  }
}

const summary = summarize(state.results, selection.promptIds.length);
console.log('══ SUMMIT ═══════════════════════════════');
console.log(`${summary.elevationFt.toLocaleString('en-US')} ft   ${summary.rank.label}   ${summary.total} / ${summary.maxPoints}\n`);
for (const result of state.results) {
  const reveal = buildReveal(bank.prompts[result.promptId]!, result);
  const text = catalog.prompts[result.promptId]!.text;
  console.log(text);
  console.log(`  You: ${reveal.yours ? `${reveal.yours.canonical} (${TIERS[reveal.yours.tier].label})` : 'out of time'}`);
  console.log(`  Lone Pine: ${reveal.lonePine.canonical}${reveal.lonePine.foundIt ? '  ← you found it' : ''}`);
  if (reveal.lonePine.fact) console.log(`    ${reveal.lonePine.fact}`);
  if (reveal.rarer.length) console.log(`  Rarer ones you might know: ${reveal.rarer.map((r) => `${r.canonical} (${TIERS[r.tier].label})`).join(', ')}`);
  console.log('');
}
console.log('Share:\n');
console.log(shareText({ climbNumber: number, results: state.results, promptCount: selection.promptIds.length, relaxed }));
rl.close();
