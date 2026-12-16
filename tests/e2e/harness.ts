/**
 * Shared setup for browser tests: a real server on a free port over the
 * built dist/, headless Chromium, and helpers to play a climb.
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { startServer } from '../../scripts/serve';

export const DATE = '2027-01-04';
/** Answers for the scheduled 2027-01-04 climb, with their expected tiers. */
export const RUN = [
  { input: 'flitz', tier: 'Tour Guide' },
  { input: 'polar plunge', tier: 'Prospie' },
  { input: 'dr suess', tier: 'Prospie' },
  { input: 'pompanoosic', tier: 'Croo' },
  { input: 'muesli', tier: 'Lone Pine' },
];

export interface Env {
  browser: Browser;
  server: Server;
  base: string;
  close(): Promise<void>;
}

export async function setup(): Promise<Env> {
  if (!existsSync(resolve(import.meta.dirname, '../../dist/index.html'))) {
    throw new Error('dist/ is missing. Run "npm run build" before "npm run test:e2e".');
  }
  // The AI judge is a fixture offline; verdicts go to a throwaway file.
  process.env.DARTILLION_FAKE_JUDGE = resolve(import.meta.dirname, 'judge-fixture.json');
  process.env.DARTILLION_JUDGMENTS_FILE = join(mkdtempSync(join(tmpdir(), 'dartillion-e2e-')), 'judgments.json');
  const server = await startServer({ port: 0, dev: true });
  const { port } = server.address() as AddressInfo;
  const browser = await chromium.launch();
  return {
    browser,
    server,
    base: `http://localhost:${port}`,
    async close() {
      await browser.close();
      await new Promise((r) => server.close(r));
    },
  };
}

export const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const DESKTOP = { viewport: { width: 1440, height: 900 } };

export async function open(env: Env, device: typeof MOBILE | typeof DESKTOP, path = `/?date=${DATE}`): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await env.browser.newContext({ ...device, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: env.base });
  // Fonts come from Google; tests run offline, so fail them fast.
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  await page.goto(env.base + path);
  return { context, page, errors };
}

export async function waitForAnswering(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelector('.prompt-card')?.getAttribute('data-phase') === 'answering', null, { timeout: 10_000 });
}

/** The fix shown in the box ("dr suess → Dr. Seuss"), or null. */
export async function suggestionShown(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const ghost = document.querySelector<HTMLElement>('.answer__ghost');
    if (!ghost || ghost.style.display === 'none') return null;
    return document.querySelector('.answer__fix')?.textContent?.replace(/^\s*→\s*/, '').trim() ?? null;
  });
}

/**
 * Type an answer and press Enter. If the box offers a typo fix, press Enter
 * again to confirm it (what a player does). Returns the fix, if one was shown.
 */
export async function answer(page: Page, input: string, opts: { confirm?: boolean } = {}): Promise<string | null> {
  await page.fill('#answer', input);
  await page.keyboard.press('Enter');
  // Wait for the answer to land: a stamp, a typo fix to confirm, or feedback.
  await page.waitForFunction(() => {
    const ghost = document.querySelector<HTMLElement>('.answer__ghost');
    return !!document.querySelector('.screen--stamp') ||
      (!!ghost && ghost.style.display !== 'none') ||
      !!document.querySelector('.answer__feedback')?.textContent?.trim();
  }, null, { timeout: 10_000 }).catch(() => undefined);
  const fix = await suggestionShown(page);
  if (fix && opts.confirm !== false) await page.keyboard.press('Enter');
  return fix;
}

/** From the trailhead through all five prompts to the summit. */
export async function playClimb(page: Page, run = RUN): Promise<void> {
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  for (const [i, step] of run.entries()) {
    await waitForAnswering(page);
    await answer(page, step.input);
    await page.waitForSelector('.screen--stamp');
    const tier = await page.locator('.stamp__tier').innerText();
    if (tier.toLowerCase() !== step.tier.toLowerCase()) throw new Error(`Prompt ${i + 1}: expected ${step.tier}, got ${tier}`);
    await page.locator('.screen--stamp .btn').click();
  }
  await page.waitForSelector('.screen--summit');
}

export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** The reveal list has loaded: open the first prompt, see its answers, close it. */
export async function waitForReveal(page: Page): Promise<void> {
  await page.waitForSelector('.rv__round');
  const first = page.locator('.rv__row').first();
  await first.click();
  await page.waitForSelector('.rv__panel .rv__chip', { timeout: 15_000 });
  await first.click();
}
