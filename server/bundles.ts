/** Loads the generated bundles from disk once per process. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PublicCatalog, ServerBank } from '../src/validate/bank';

let cached: { bank: ServerBank; catalog: PublicCatalog } | null = null;

export function loadBundles(dir = join(process.cwd(), 'generated')): { bank: ServerBank; catalog: PublicCatalog } {
  if (cached) return cached;
  try {
    const bank = JSON.parse(readFileSync(join(dir, 'answer-bank.server.json'), 'utf8')) as ServerBank;
    const catalog = JSON.parse(readFileSync(join(dir, 'public-catalog.json'), 'utf8')) as PublicCatalog;
    cached = { bank, catalog };
    return cached;
  } catch (e) {
    throw new Error(`Couldn't read the content bundles in ${dir}. Run "npm run content:build" first. (${(e as Error).message})`);
  }
}
