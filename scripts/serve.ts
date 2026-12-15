/**
 * Local server: dist/ as static files plus the API.
 *   npm start                    production rules (verified prompts only)
 *   npm start -- --dev           serve drafts too and allow ?date= previews
 * Env: PORT, DARTILLION_SECRET, DARTILLION_ALLOW_UNVERIFIED, UPSTASH_REDIS_REST_URL/TOKEN
 */
import { createServer, type Server } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contextFromEnv, handleNode, send } from '../server/node';
import type { ServerContext } from '../server/handlers';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.map': 'application/json',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export function startServer(options: { port: number; dev: boolean; ctx?: Partial<ServerContext> }): Promise<Server> {
  const ctx = contextFromEnv({
    ...(options.dev ? { allowUnverified: true, allowDateOverride: true } : {}),
    ...options.ctx,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      handleNode(ctx, req, res).catch((e) => {
        console.error(e);
        if (!res.headersSent) send(res, 500, { error: { code: 'server_error', message: 'Something went wrong.' } });
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = normalize(join(DIST, rel));
    if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    const immutable = rel.startsWith('/assets/') && !options.dev;
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((resolveListen) => server.listen(options.port, () => resolveListen(server)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dev = process.argv.includes('--dev');
  const port = Number(process.env.PORT ?? 5173);
  if (!existsSync(join(DIST, 'index.html'))) {
    console.error('dist/ is missing. Run "npm run build" first.');
    process.exit(1);
  }
  await startServer({ port, dev });
  console.log(`Dartillion on http://localhost:${port}${dev ? ' (dev: drafts allowed, ?date=YYYY-MM-DD previews)' : ''}`);
}
