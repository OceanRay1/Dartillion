/**
 * Where accepted answers and misses are counted for offline retiering.
 * Counts never flow back to players.
 */
export interface AnswerLog {
  recordAnswer(dateKey: string, promptId: string, answerId: string, deviceId: string): Promise<void>;
  recordMiss(dateKey: string, promptId: string, input: string): Promise<void>;
}

export const noopLog: AnswerLog = {
  async recordAnswer() {},
  async recordMiss() {},
};

const DEDUPE_THEN_COUNT = `
if redis.call('SADD', KEYS[1], ARGV[1]) == 1 then
  redis.call('HINCRBY', KEYS[2], ARGV[2], 1)
end
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('EXPIRE', KEYS[2], ARGV[3])
return 1`;

const TTL_SECONDS = 400 * 24 * 60 * 60;

/** Upstash Redis over its REST API, so no client library is needed. */
export function upstashLog(url: string, token: string, fetchImpl: typeof fetch = fetch): AnswerLog {
  const send = async (commands: Array<Array<string | number>>) => {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`Upstash responded ${res.status}`);
  };
  return {
    recordAnswer: (d, p, a, v) =>
      send([['EVAL', DEDUPE_THEN_COUNT, 2, `d:${d}:${p}`, `c:${d}:${p}`, v, a, TTL_SECONDS]]),
    recordMiss: (d, p, input) =>
      send([
        ['LPUSH', `m:${d}:${p}`, input.slice(0, 60)],
        ['LTRIM', `m:${d}:${p}`, 0, 499],
        ['EXPIRE', `m:${d}:${p}`, TTL_SECONDS],
      ]),
  };
}

/** Never let logging slow or break an answer. */
export async function bestEffort(task: Promise<void>, ms = 800): Promise<void> {
  try {
    await Promise.race([task, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
  } catch {
    // Counting is optional; the answer response is not.
  }
}
