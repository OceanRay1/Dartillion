/**
 * Bundles the client with esbuild and writes dist/:
 *   dist/index.html, dist/assets/app-[hash].js, dist/assets/styles-[hash].css, public files.
 * Usage: tsx scripts/build-web.ts [--dev]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

export const ROOT = resolve(import.meta.dirname, '..');
export const DIST = join(ROOT, 'dist');
const WEB = join(ROOT, 'web');

function writeHtml(metafile: esbuild.Metafile): void {
  const outputs = Object.keys(metafile.outputs);
  const pick = (prefix: string, ext: string) => {
    const file = outputs.find((o) => basename(o).startsWith(prefix) && o.endsWith(ext));
    if (!file) throw new Error(`No ${prefix}*${ext} in build output.`);
    return `/assets/${basename(file)}`;
  };
  const html = readFileSync(join(WEB, 'index.html'), 'utf8')
    .replace('%APP_CSS%', pick('styles', '.css'))
    .replace('%APP_JS%', pick('app', '.js'));
  writeFileSync(join(DIST, 'index.html'), html);
}

export function webBuildOptions(dev: boolean): esbuild.BuildOptions {
  return {
    entryPoints: { app: join(WEB, 'src/main.ts'), styles: join(WEB, 'styles/main.css') },
    bundle: true,
    outdir: join(DIST, 'assets'),
    entryNames: dev ? '[name]' : '[name]-[hash]',
    format: 'esm',
    target: ['es2020', 'safari15', 'chrome100', 'firefox100'],
    minify: !dev,
    sourcemap: true,
    metafile: true,
    legalComments: 'none',
    logLevel: 'warning',
    define: { __DEV__: JSON.stringify(dev) },
    plugins: [
      {
        name: 'html',
        setup(build) {
          build.onEnd((result) => {
            if (result.errors.length === 0 && result.metafile) writeHtml(result.metafile);
          });
        },
      },
    ],
  };
}

export function prepareDist(): void {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  const pub = join(WEB, 'public');
  if (existsSync(pub)) cpSync(pub, DIST, { recursive: true });
}

export async function buildWeb(dev = false): Promise<esbuild.BuildResult> {
  prepareDist();
  return esbuild.build(webBuildOptions(dev));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dev = process.argv.includes('--dev');
  const result = await buildWeb(dev);
  const bytes = Object.values(result.metafile!.outputs).reduce((s, o) => s + o.bytes, 0);
  console.log(`Built web client (${dev ? 'dev' : 'production'}), ${(bytes / 1024).toFixed(0)} KB including source maps.`);
}
