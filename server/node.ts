/** Adapts `route` to Node's http request/response, for local serving and Vercel. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GAME_CONFIG } from '../src/engine/config';
import { loadBundles } from './bundles';
import { route, type ServerContext } from './handlers';
import { noopLog, upstashLog } from './log';

const MAX_BODY = 8 * 1024;
const DEV_SECRET = 'dartillion-dev-secret-change-me';

export function contextFromEnv(overrides: Partial<ServerContext> = {}): ServerContext {
  const { bank, catalog } = loadBundles();
  const env = process.env;
  const secret = env.DARTILLION_SECRET ?? DEV_SECRET;
  if (secret === DEV_SECRET && env.NODE_ENV === 'production') {
    console.warn('DARTILLION_SECRET is not set; start tokens use a development secret.');
  }
  return {
    bank,
    catalog,
    secret,
    now: Date.now,
    log: env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN ? upstashLog(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN) : noopLog,
    allowUnverified: env.DARTILLION_ALLOW_UNVERIFIED === '1',
    allowDateOverride: env.DARTILLION_ALLOW_DATE_OVERRIDE === '1',
    config: GAME_CONFIG,
    ...overrides,
  };
}

async function readJson(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.method !== 'POST') return {};
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body; // pre-parsed by the platform
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('too_large');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

export async function handleNode(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (e) {
    const tooLarge = (e as Error).message === 'too_large';
    send(res, tooLarge ? 413 : 400, { error: { code: tooLarge ? 'too_large' : 'bad_json', message: 'That request couldn’t be read.' } });
    return;
  }
  const result = await route(ctx, req.method ?? 'GET', url, body);
  send(res, result.status, result.body, result.headers);
}

/** Vercel function entry: one shared context per warm instance. */
let shared: ServerContext | null = null;
export function vercelHandler(pathname: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      shared ??= contextFromEnv();
    } catch (e) {
      console.error(e);
      send(res, 503, { error: { code: 'no_content', message: 'The climb isn’t ready yet.' } });
      return;
    }
    const url = new URL(req.url ?? pathname, 'http://localhost');
    url.pathname = pathname; // Vercel may rewrite; route by the file's own path.
    req.url = url.pathname + url.search;
    await handleNode(shared, req, res);
  };
}
