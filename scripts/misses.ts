/**
 * The most common rejected guesses, from the live answer log (Upstash).
 *   npm run content:misses -- [--days 14] [--prompt LIFE-0001]
 * Add the valid ones with npm run content:add.
 */
import { addDays, dateKeyFor } from '../src/schedule/dateKey';

const value = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const url = process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN;
if (!url || !token) {
  console.error('Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (the same ones the site uses).');
  process.exit(1);
}
const call = async (cmd: Array<string | number>) => {
  const res = await fetch(`${url.replace(/\/$/, '')}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify([cmd]) });
  return ((await res.json()) as Array<{ result: unknown }>)[0]?.result;
};
const days = Number(value('days') ?? 14);
const only = value('prompt');
const today = dateKeyFor(Date.now());
const counts = new Map<string, Map<string, number>>();
for (let i = 0; i < days; i++) {
  const d = addDays(today, -i);
  const keys = ((await call(['KEYS', `m:${d}:*`])) as string[] | null) ?? [];
  for (const key of keys) {
    const prompt = key.split(':')[2]!;
    if (only && prompt !== only) continue;
    const inputs = ((await call(['LRANGE', key, 0, 499])) as string[] | null) ?? [];
    const m = counts.get(prompt) ?? new Map<string, number>();
    for (const input of inputs) {
      const k = input.trim().toLowerCase();
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    counts.set(prompt, m);
  }
}
for (const [prompt, m] of [...counts].sort()) {
  const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log(`\n${prompt}`);
  for (const [input, n] of top) console.log(`  ${String(n).padStart(4)}  ${input}`);
}
console.log('\nAdd the valid ones: npm run content:add -- <PROMPT-ID> "answer"');
