/**
 * npm run dev: build content, watch the client, serve with dev rules.
 * Content changes need a restart (or `npm run content:build` in another shell, then a restart).
 */
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { prepareDist, webBuildOptions } from './build-web';
import { startServer } from './serve';

execFileSync('npx', ['tsx', 'scripts/build-content.ts'], { stdio: 'inherit' });
prepareDist();
const ctx = await esbuild.context(webBuildOptions(true));
await ctx.watch();
const port = Number(process.env.PORT ?? 5173);
await startServer({ port, dev: true });
console.log(`\nDartillion dev server: http://localhost:${port}`);
console.log('Preview any day with http://localhost:' + port + '/?date=2027-01-04\n');
