import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DESKTOP, MOBILE, RUN, answer, horizontalOverflow, open, playClimb, setup, waitForAnswering, type Env } from './harness';

let env: Env;
before(async () => (env = await setup()));
after(async () => env?.close());

test('mobile: full climb, misses, stamps, summit, reveal', async () => {
  const { context, page, errors } = await open(env, MOBILE);
  await page.waitForSelector('.screen--trailhead');
  assert.equal(await horizontalOverflow(page), 0, 'no sideways scroll on the trailhead');

  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  await page.waitForSelector('.screen--prompt');
  assert.equal(await page.locator('.prompt-card').getAttribute('data-phase'), 'read_in');
  assert.equal(await page.locator('.answer__go').isDisabled(), true, 'Go is disabled during read-in');
  await waitForAnswering(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'answer', 'input is focused');
  assert.equal(await horizontalOverflow(page), 0, 'no sideways scroll on the prompt');

  await answer(page, 'narp');
  await page.waitForFunction(() => document.querySelector('#answer-feedback')?.textContent?.includes('Not on the list'));
  assert.equal(await page.locator('.prompt-card').getAttribute('data-phase'), 'answering', 'a miss keeps the prompt open');
  await answer(page, 'clitz');
  await page.waitForFunction(() => document.querySelector('#answer-feedback')?.textContent?.includes('more specific'));

  await answer(page, RUN[0]!.input);
  await page.waitForSelector('.screen--stamp');
  assert.equal(await page.locator('.stamp__tier').innerText(), 'TOUR GUIDE');
  assert.match(await page.locator('.stamp__answer').innerText(), /flitz/);
  await page.locator('.screen--stamp .btn').click();

  for (const step of RUN.slice(1)) {
    await waitForAnswering(page);
    await answer(page, step.input);
    await page.waitForSelector('.screen--stamp');
    assert.equal((await page.locator('.stamp__tier').innerText()).toLowerCase(), step.tier.toLowerCase());
    if (step.input === 'dr suess') assert.match(await page.locator('.stamp__answer').innerText(), /Read as Dr\. Seuss/);
    await page.locator('.screen--stamp .btn').click();
  }

  await page.waitForSelector('.screen--summit');
  assert.equal(await page.locator('.summit__elev').innerText(), '2,113 ft');
  assert.equal(await page.locator('.summit__rank').innerText(), 'Above Treeline');
  await page.waitForSelector('.reveal');
  assert.equal(await page.locator('.reveal').count(), 5);
  assert.match(await page.locator('.reveal').nth(4).innerText(), /You found the Lone Pine/);
  assert.equal(await horizontalOverflow(page), 0, 'no sideways scroll on the summit');
  assert.deepEqual(errors, []);
  await context.close();
});

test('desktop: full climb and sharing (copy text, save image)', async () => {
  const { context, page, errors } = await open(env, DESKTOP);
  await playClimb(page);
  assert.equal(await horizontalOverflow(page), 0);

  await page.getByRole('button', { name: 'Copy result' }).click();
  await page.waitForFunction(() => document.getElementById('toast')?.textContent === 'Result copied');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied, `Dartillion #1 · 2,113 ft\n▂▁▁▇█\nAbove Treeline\n${env.base}`);
  for (const a of RUN) assert.ok(!copied.toLowerCase().includes(a.input), 'share text has no answers');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save image' }).click()]);
  assert.equal(download.suggestedFilename(), 'dartillion-1.png');
  const png = await readFile((await download.path())!);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1080, 'width');
  assert.equal(png.readUInt32BE(20), 1350, 'height');
  assert.deepEqual(errors, []);
  await context.close();
});

test('refresh mid-prompt resumes with that prompt timed out; the climb still finishes', async () => {
  const { context, page } = await open(env, MOBILE);
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  await waitForAnswering(page);
  await answer(page, 'blitz');
  await page.waitForSelector('.screen--stamp');
  await page.locator('.screen--stamp .btn').click();
  await waitForAnswering(page);
  await page.reload();

  await page.waitForSelector('.screen--stamp');
  assert.equal(await page.locator('.stamp__tier').innerText(), 'OUT OF TIME');
  assert.match(await page.locator('.stamp__note').innerText(), /left mid-prompt/);
  await page.locator('.screen--stamp .btn').click();
  for (const step of RUN.slice(2)) {
    await waitForAnswering(page);
    await answer(page, step.input);
    await page.waitForSelector('.screen--stamp');
    await page.locator('.screen--stamp .btn').click();
  }
  await page.waitForSelector('.screen--summit');
  // 10 (blitz) + 0 + 10 + 85 + 100 = 205 points → 1,969 ft.
  assert.equal(await page.locator('.summit__elev').innerText(), '1,969 ft');
  await page.waitForSelector('.reveal');
  await context.close();
});

test('a finished day stays finished: reload shows the summit; stats count it', async () => {
  const { context, page } = await open(env, MOBILE);
  await playClimb(page);
  await page.waitForSelector('.reveal');
  await page.reload();
  await page.waitForSelector('.screen--summit');
  assert.equal(await page.locator('.summit__elev').innerText(), '2,113 ft');
  await page.waitForSelector('.reveal');
  assert.equal(await page.locator('.reveal').count(), 5, 'the stored reveal renders without replaying');

  await page.getByRole('button', { name: 'Your stats' }).first().click();
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /1\s*Trail day/);
  assert.match(await dialog.innerText(), /1\s*Lone Pine/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' }).catch(() => undefined);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'Escape closes the sheet');
  await context.close();
});

test('menus: How to play, Settings toggles persist, sound toggle', async () => {
  const { context, page } = await open(env, DESKTOP);
  await page.waitForSelector('.screen--trailhead');
  await page.getByRole('button', { name: 'How to play' }).first().click();
  assert.match(await page.locator('dialog[open]').innerText(), /Rarer answers climb higher/);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel(/Relaxed timer/).check();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.waitForFunction(() => document.querySelector('.trailhead__meta')?.textContent?.includes('Relaxed timer is on.'));

  const sound = page.getByRole('button', { name: 'Sound' });
  assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  await sound.click();
  assert.equal(await sound.getAttribute('aria-pressed'), 'false');

  await page.reload();
  await page.waitForFunction(() => document.querySelector('.trailhead__meta')?.textContent?.includes('Relaxed timer is on.'));
  assert.equal(await page.getByRole('button', { name: 'Sound' }).getAttribute('aria-pressed'), 'false');

  // Relaxed climbs get 40 seconds and say so when shared.
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  await waitForAnswering(page);
  assert.ok(Number(await page.locator('.clock').innerText()) > 30);
  await context.close();
});

test('keyboard only: the whole climb works with Tab and Enter', async () => {
  const { context, page } = await open(env, DESKTOP);
  await page.waitForSelector('.screen--trailhead');
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('Start today'));
  await page.keyboard.press('Enter');
  for (const step of RUN) {
    await waitForAnswering(page);
    await page.keyboard.type(step.input);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.screen--stamp');
    await page.waitForFunction(() => document.activeElement?.closest('.screen--stamp') !== null);
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector('.screen--summit');
  await context.close();
});

test('server errors show a recoverable state', async () => {
  const { context, page } = await open(env, MOBILE, '/');
  await page.waitForSelector('.screen--trailhead, .screen--status');
  await context.close();
  const ctx2 = await env.browser.newContext(MOBILE);
  await ctx2.route('**/api/today**', (r) => r.fulfill({ status: 500, body: '{"error":{"code":"server_error","message":"Something went wrong on our end."}}', contentType: 'application/json' }));
  await ctx2.route(/fonts\./, (r) => r.abort());
  const p2 = await ctx2.newPage();
  await p2.goto(env.base);
  await p2.waitForSelector('text=Today’s climb didn’t load', { timeout: 15_000 });
  await ctx2.unroute('**/api/today**');
  await p2.getByRole('button', { name: 'Try again' }).click();
  await p2.waitForSelector('.screen--trailhead');
  await ctx2.close();
});

test('menus that would open over a running clock are hidden during a prompt', async () => {
  const { context, page } = await open(env, MOBILE);
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  await waitForAnswering(page);
  assert.equal(await page.getByRole('button', { name: 'Settings' }).isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Sound' }).isVisible(), true);
  await answer(page, 'blitz');
  await page.waitForSelector('.screen--stamp');
  assert.equal(await page.getByRole('button', { name: 'Settings' }).isVisible(), true);
  await context.close();
});
