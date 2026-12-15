/**
 * Where judgments persist, so the same guess always gets the same verdict
 * and score. Upstash Redis in production; a JSON file locally; memory in tests.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Judgment } from './judge';

export interface StoredJudgment {
  promptId: string;
  key: string;
  judgment: Judgment;
}

export interface JudgmentStore {
  get(promptId: string, key: string): Promise<Judgment | null>;
  /** Saves only if no verdict exists yet; returns whichever verdict is stored. */
  putIfAbsent(promptId: string, key: string, judgment: Judgment): Promise<Judgment>;
  byAnswerId(promptId: string, answerId: string): Promise<Judgment | null>;
  all(): Promise<StoredJudgment[]>;
  /** Overwrite (nightly verifier: merged or revoked). */
  update(promptId: string, key: string, judgment: Judgment): Promise<void>;
}

type Data = Record<string, Record<string, Judgment>>;

function fromData(load: () => Data, save: (d: Data) => void): JudgmentStore {
  const findById = (d: Data, promptId: string, answerId: string) =>
    Object.values(d[promptId] ?? {}).find((j) => j.valid && j.answerId === answerId) ?? null;
  return {
    async get(promptId, key) {
      return load()[promptId]?.[key] ?? null;
    },
    async putIfAbsent(promptId, key, judgment) {
      const d = load();
      const bucket = (d[promptId] ??= {});
      // Two different spellings of one new answer share its first verdict's id and tier.
      const sibling = judgment.valid ? findById(d, promptId, judgment.answerId) : null;
      const stored = bucket[key] ?? (sibling ? { ...judgment, tier: sibling.tier, signals: sibling.signals, canonical: sibling.canonical } : judgment);
      bucket[key] = stored;
      save(d);
      return stored;
    },
    async byAnswerId(promptId, answerId) {
      return findById(load(), promptId, answerId);
    },
    async all() {
      const d = load();
      return Object.entries(d).flatMap(([promptId, bucket]) => Object.entries(bucket).map(([key, judgment]) => ({ promptId, key, judgment })));
    },
    async update(promptId, key, judgment) {
      const d = load();
      (d[promptId] ??= {})[key] = judgment;
      save(d);
    },
  };
}

export function memoryStore(initial: Data = {}): JudgmentStore & { data: Data } {
  const data = structuredClone(initial);
  return Object.assign(fromData(() => data, () => undefined), { data });
}

/** A JSON file; fine for one local server process. */
export function fileStore(path: string): JudgmentStore {
  let cache: Data | null = null;
  const load = (): Data => {
    if (cache) return cache;
    cache = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Data) : {};
    return cache;
  };
  const save = (d: Data) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(d, null, 2));
    renameSync(`${path}.tmp`, path);
  };
  return fromData(load, save);
}

/** Upstash Redis over REST: hash jdg:<prompt> of key → judgment JSON. */
export function upstashStore(url: string, token: string, fetchImpl: typeof fetch = fetch): JudgmentStore {
  const base = url.replace(/\/$/, '');
  const run = async (commands: Array<Array<string | number>>): Promise<Array<{ result: unknown }>> => {
    const res = await fetchImpl(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`Upstash responded ${res.status}`);
    return (await res.json()) as Array<{ result: unknown }>;
  };
  const parse = (v: unknown): Judgment | null => (typeof v === 'string' ? (JSON.parse(v) as Judgment) : null);
  const idKey = (answerId: string) => `id:${answerId}`;
  return {
    async get(promptId, key) {
      const [r] = await run([['HGET', `jdg:${promptId}`, key]]);
      return parse(r?.result);
    },
    async putIfAbsent(promptId, key, judgment) {
      const h = `jdg:${promptId}`;
      // First valid verdict for an answer id fixes its tier for every spelling.
      let toStore = judgment;
      if (judgment.valid) {
        const [first] = await run([['HSETNX', h, idKey(judgment.answerId), JSON.stringify(judgment)], ['HGET', h, idKey(judgment.answerId)]]).then((r) => [r[1]]);
        const sibling = parse(first?.result);
        if (sibling) toStore = { ...judgment, tier: sibling.tier, signals: sibling.signals, canonical: sibling.canonical };
      }
      const r = await run([['HSETNX', h, key, JSON.stringify(toStore)], ['HGET', h, key], ['SADD', 'jdg:prompts', promptId]]);
      return parse(r[1]?.result) ?? toStore;
    },
    async byAnswerId(promptId, answerId) {
      const [r] = await run([['HGET', `jdg:${promptId}`, idKey(answerId)]]);
      const j = parse(r?.result);
      return j && j.valid ? j : null;
    },
    async all() {
      const [p] = await run([['SMEMBERS', 'jdg:prompts']]);
      const prompts = (p?.result as string[] | null) ?? [];
      const out: StoredJudgment[] = [];
      for (const promptId of prompts) {
        const [r] = await run([['HGETALL', `jdg:${promptId}`]]);
        const flat = (r?.result as string[] | null) ?? [];
        for (let i = 0; i + 1 < flat.length; i += 2) {
          const key = flat[i]!;
          if (key.startsWith('id:')) continue;
          const j = parse(flat[i + 1]);
          if (j) out.push({ promptId, key, judgment: j });
        }
      }
      return out;
    },
    async update(promptId, key, judgment) {
      const h = `jdg:${promptId}`;
      await run([['HSET', h, key, JSON.stringify(judgment)], ['HSET', h, idKey(judgment.answerId), JSON.stringify(judgment)]]);
    },
  };
}
