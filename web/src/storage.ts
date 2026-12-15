/**
 * Everything the game remembers lives in one versioned localStorage entry.
 * If storage is unavailable (private browsing, quota), the game still runs
 * in memory and says so.
 */
import type { SavedProgress } from '../../src/engine/machine';
import type { PromptResult } from '../../src/engine/types';
import type { PromptReveal } from '../../src/validate/reveal';

export interface Settings {
  sound: boolean;
  relaxed: boolean;
  /** 'system' follows prefers-reduced-motion. */
  motion: 'system' | 'reduce';
  seenHowTo: boolean;
}

export interface StoredProgress {
  dateKey: string;
  promptIds: string[];
  relaxed: boolean;
  /** Start token per prompt index, fetched before the prompt appears. */
  tokens: Array<string | null>;
  saved: SavedProgress;
  /** Display data for the prompts, so a resumed climb renders before the network answers. */
  prompts: Array<{ id: string; text: string; scope?: string }>;
  climbNumber: number;
}

export interface ClimbRecord {
  dateKey: string;
  climbNumber: number;
  prompts: Array<{ id: string; text: string }>;
  results: PromptResult[];
  total: number;
  maxPoints: number;
  elevationFt: number;
  rankId: string;
  relaxed: boolean;
  finishedAt: number;
  reveals: PromptReveal[] | null;
  tokens: Array<string | null>;
}

export interface SaveData {
  version: 1;
  deviceId: string;
  settings: Settings;
  records: Record<string, ClimbRecord>;
  progress: StoredProgress | null;
}

export const STORAGE_KEY = 'dartillion:v1';
const MAX_RECORDS = 400;

export const DEFAULT_SETTINGS: Settings = { sound: true, relaxed: false, motion: 'system', seenHowTo: false };

type Backend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function newDeviceId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'dev-' + Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
}

function fresh(): SaveData {
  return { version: 1, deviceId: newDeviceId(), settings: { ...DEFAULT_SETTINGS }, records: {}, progress: null };
}

function sanitize(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<SaveData>;
  if (d.version !== 1 || typeof d.deviceId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(d.deviceId)) return null;
  const records: Record<string, ClimbRecord> = {};
  if (d.records && typeof d.records === 'object') {
    for (const [k, r] of Object.entries(d.records)) {
      if (r && typeof r === 'object' && Array.isArray((r as ClimbRecord).results) && typeof (r as ClimbRecord).total === 'number') records[k] = r as ClimbRecord;
    }
  }
  const p = d.progress;
  const progress =
    p && typeof p === 'object' && typeof p.dateKey === 'string' && Array.isArray(p.promptIds) && p.saved && Array.isArray(p.saved.results)
      ? p
      : null;
  return {
    version: 1,
    deviceId: d.deviceId,
    settings: { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) },
    records,
    progress,
  };
}

export interface Store {
  readonly data: SaveData;
  /** False when nothing will survive a reload. */
  readonly persistent: boolean;
  update(fn: (data: SaveData) => void): void;
}

export function createStore(backend: Backend | null): Store {
  let persistent = backend !== null;
  let data: SaveData = fresh();
  if (backend) {
    try {
      const raw = backend.getItem(STORAGE_KEY);
      if (raw) data = sanitize(JSON.parse(raw)) ?? fresh();
    } catch {
      data = fresh(); // corrupted or unreadable: start clean rather than crash
    }
  }

  const write = () => {
    if (!backend || !persistent) return;
    const keys = Object.keys(data.records).sort();
    if (keys.length > MAX_RECORDS) for (const k of keys.slice(0, keys.length - MAX_RECORDS)) delete data.records[k];
    try {
      backend.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      persistent = false;
    }
  };
  write();

  return {
    get data() {
      return data;
    },
    get persistent() {
      return persistent;
    },
    update(fn) {
      fn(data);
      write();
    },
  };
}

export function browserBackend(): Backend | null {
  try {
    const s = window.localStorage;
    const probe = '__dartillion_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}
