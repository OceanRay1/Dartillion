/**
 * npm run daily: the nightly autopilot (see scripts/daily/lib.ts).
 *   --ahead N        days to keep scheduled (default 7)
 *   --serve sourced  statuses the live site serves (verified | sourced; default sourced)
 *   --no-generate    don't research new prompts
 * Env: ANTHROPIC_API_KEY (required for verify/generate), UPSTASH_REDIS_REST_URL/TOKEN
 *      (where the live judge saved its verdicts), DARTILLION_RESEARCH_MODEL.
 */
import { resolve } from 'node:path';
import { DEFAULT_RESEARCH_MODEL, anthropicLlm } from '../server/ai/llm';
import { fileStore, upstashStore } from '../server/ai/store';
import { dateKeyFor } from '../src/schedule/dateKey';
import type { PromptStatus } from '../src/schedule/select';
import { runDaily } from './daily/lib';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const env = process.env;
const llm = env.ANTHROPIC_API_KEY ? anthropicLlm(env.ANTHROPIC_API_KEY) : null;
const store = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
  ? upstashStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN)
  : fileStore(resolve('data', 'judgments.json'));
const serve: PromptStatus[] = arg('serve') === 'verified' ? ['verified'] : ['verified', 'sourced'];

if (!llm) console.warn('ANTHROPIC_API_KEY is not set: skipping verification and research; only scheduling from existing prompts.');

const result = await runDaily({
  contentDir: resolve('content'),
  today: arg('today') ?? dateKeyFor(Date.now()),
  llm,
  store,
  model: env.DARTILLION_RESEARCH_MODEL ?? DEFAULT_RESEARCH_MODEL,
  serve,
  aheadDays: Number(arg('ahead') ?? 7),
  maxVerify: Number(arg('max-verify') ?? 60),
  maxGenerate: process.argv.includes('--no-generate') ? 0 : Number(arg('max-generate') ?? 6),
  timeoutMs: 180_000,
  log: (line) => console.log(line),
});
console.log(JSON.stringify(result, null, 2));
