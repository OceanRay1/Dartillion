import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadContent } from '../../src/content/load';
import { climbNumber } from '../../src/schedule/dateKey';
import { FEEDBACK } from '../../web/src/copy';
import { DESKTOP, MOBILE, RUN, answer, horizontalOverflow, open, playClimb, setup, waitForAnswering, waitForReveal, type Env } from './harness';

/** The browser-test day and its climb number, from the schedule (both move when it does). */
const TEST_DAY = '2027-01-08';
const CLIMB = climbNumber(TEST_DAY, loadContent(resolve(import.meta.dirname, '..', '..', 'content')).content.schedule.launch);
/** The miss message, from the game's own copy. */
const MISS = FEEDBACK.miss;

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
  await page.waitForFunction((miss) => document.querySelector('#answer-feedback')?.textContent?.includes(miss), MISS);
  assert.equal(await page.locator('.prompt-card').getAttribute('data-phase'), 'answering', 'a miss keeps the prompt open');
  await answer(page, 'fxitz');
  await page.waitForFunction(() => document.querySelector('#answer-feedback')?.textContent?.includes('more specific'));

  await answer(page, RUN[0]!.input);
  await page.waitForSelector('.screen--stamp');
  assert.equal(await page.locator('.stamp__tier').innerText(), 'TOUR GUIDE');
  assert.match(await page.locator('.stamp__answer').innerText(), /flitz/);
  await page.locator('.screen--stamp .btn').click();

  for (const step of RUN.slice(1)) {
    await waitForAnswering(page);
    const fix = await answer(page, step.input);
    // A typo is shown as a fix in the box and scores only on a second Enter.
    if (step.input === 'dr suess') assert.equal(fix, 'Dr. Seuss');
    await page.waitForSelector('.screen--stamp');
    assert.equal((await page.locator('.stamp__tier').innerText()).toLowerCase(), step.tier.toLowerCase());
    if (step.input === 'dr suess') assert.match(await page.locator('.stamp__answer').innerText(), /Dr\. Seuss/);
    await page.locator('.screen--stamp .btn').click();
  }

  await page.waitForSelector('.screen--summit');
  assert.equal(await page.locator('.summit__elev').innerText(), '2,113 ft');
  assert.equal(await page.locator('.summit__rank').innerText(), 'Above Treeline');
  await waitForReveal(page);
  assert.equal(await page.locator('.rv__round').count(), 5);
  assert.match(await page.locator('.rv__round').nth(4).innerText(), /Lone Pine/i);
  // Tap a prompt: every answer for it, with tier filters and search.
  await page.locator('.rv__row').nth(1).click();
  await page.waitForSelector('.rv__panel .rv__chip');
  assert.ok((await page.locator('.rv__answer').count()) > 3);
  await page.fill('.rv__search', 'zzzz-not-an-answer');
  assert.match(await page.locator('.rv__foot').innerText(), /No answers match/);
  assert.ok(!/skip ad|@|https?:/i.test(await page.locator('.rv').innerText()), 'no page junk in the reveal');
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
  assert.equal(copied, [
    `Dartillion #${CLIMB} · 2,113 ft`,
    '▂▁▁▇█',
    'Above Treeline · 1 Lone Pine',
    'Passed: Tour guides stop walking backwards',
    `Beat my climb: ${env.base}/?vs=2113&c=${CLIMB}`,
  ].join('\n'));
  for (const a of RUN) assert.ok(!copied.toLowerCase().includes(a.input), 'share text has no answers');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save image' }).click()]);
  assert.equal(download.suggestedFilename(), `dartillion-${CLIMB}.png`);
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
  await waitForReveal(page);
  await context.close();
});

test('a finished day stays finished: reload shows the summit; stats count it', async () => {
  const { context, page } = await open(env, MOBILE);
  await playClimb(page);
  await waitForReveal(page);
  await page.reload();
  await page.waitForSelector('.screen--summit');
  assert.equal(await page.locator('.summit__elev').innerText(), '2,113 ft');
  await waitForReveal(page);
  assert.equal(await page.locator('.rv__round').count(), 5, 'the stored reveal renders without replaying');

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

test('a friend’s challenge link sets the height to beat, and the summit compares', async () => {
  const { context, page } = await open(env, MOBILE, `/?date=${TEST_DAY}&vs=3000&c=${CLIMB}`);
  await page.waitForSelector('.trailhead__challenge');
  assert.match(await page.locator('.trailhead__challenge').innerText(), /A friend reached 3,000 ft/);
  await playClimb(page);
  assert.equal(await page.locator('.summit__challenge').innerText(), '887 ft short of your friend’s 3,000 ft.');
  assert.match(await page.locator('.summit__chips').innerText(), /1\s*Lone Pine/);
  // A link for a different day's climb is ignored.
  const other = await open(env, MOBILE, `/?date=2027-01-08&vs=3000&c=9`);
  await other.page.waitForSelector('.screen--trailhead');
  assert.equal(await other.page.locator('.trailhead__challenge').count(), 0);
  await other.context.close();
  await context.close();
});

test('after each answer the camera climbs: counter rises and a landmark is named', async () => {
  const { context, page } = await open(env, MOBILE);
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  for (const a of ['flitz', 'polar plunge', 'dr suess', 'pompanoosic']) {
    await waitForAnswering(page);
    await answer(page, a);
    await page.waitForSelector('.screen--stamp');
    if (a !== 'pompanoosic') await page.locator('.screen--stamp .btn').click();
  }
  // 35 points (336 ft) → 120 points (1,152 ft): crosses two landmarks.
  assert.equal(await page.locator('.stamp__gain').innerText(), '+816 ft');
  await page.waitForFunction(() => document.querySelector('.stamp')?.getAttribute('data-landed') === 'true');
  assert.equal(await page.locator('.stamp__elev-value').innerText(), '1,152');
  assert.match(await page.locator('.stamp__landmark').innerText(), /Passed\s*Sunrikers catch their breath/i);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('altimeter')!).opacity), '1');
  await context.close();
});

test('answers the bank lacks are judged on the spot and keep their score', async () => {
  const { context, page } = await open(env, MOBILE);
  await page.getByRole('button', { name: 'Start today’s climb' }).click();
  for (const a of ['blitz', 'polar plunge', 'dr seuss']) {
    await waitForAnswering(page);
    await answer(page, a);
    await page.waitForSelector('.screen--stamp');
    await page.locator('.screen--stamp .btn').click();
  }
  await waitForAnswering(page);
  await answer(page, 'zzz town');
  await page.waitForFunction((miss) => document.querySelector('#answer-feedback')?.textContent?.includes(miss), MISS);
  await answer(page, 'w lebanon nh');
  await page.waitForSelector('.screen--stamp');
  assert.equal(await page.locator('.stamp__tier').innerText(), 'TRIPPEE', 'a new spelling of a known answer gets the known answer’s tier');
  assert.match(await page.locator('.stamp__answer').innerText(), /Read as West Lebanon/);
  await context.close();

  // A genuinely new answer, judged once; a second player gets the identical score.
  for (const run of [1, 2]) {
    const { context: c2, page: p2 } = await open(env, MOBILE);
    await p2.getByRole('button', { name: 'Start today’s climb' }).click();
    for (const a of ['blitz', 'polar plunge', 'dr seuss', 'Hartford Village', 'muesli']) {
      await waitForAnswering(p2);
      await answer(p2, a);
      await p2.waitForSelector('.screen--stamp');
      if (a === 'Hartford Village') {
        assert.equal(await p2.locator('.stamp__tier').innerText(), 'CROO', `run ${run}`);
        assert.match(await p2.locator('.stamp__judged').innerText(), /trail judge checked it/);
      }
      await p2.locator('.screen--stamp .btn').click();
    }
    await waitForReveal(p2);
    assert.match(await p2.locator('.rv__round').nth(3).innerText(), /Hartford Village/);
    await c2.close();
  }
});

test('the prompt sign and its timer stay on screen on short laptops and phones', async () => {
  for (const viewport of [{ width: 1366, height: 640 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    const ctx = await env.browser.newContext({ viewport });
    await ctx.route(/fonts\./, (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`${env.base}/?date=2027-01-08`);
    await page.waitForSelector('.screen--trailhead');
    const start = await page.getByRole('button', { name: 'Start today’s climb' }).boundingBox();
    assert.ok(start && start.y >= 0 && start.y + start.height <= viewport.height, `start button visible at ${viewport.width}x${viewport.height}`);
    await page.getByRole('button', { name: 'Start today’s climb' }).click();
    await waitForAnswering(page);
    // The sign has dropped in: the whole card, the input and the timer bar are inside the viewport.
    await page.waitForFunction(() => {
      const r = document.querySelector('.prompt-card')!.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    }, null, { timeout: 5_000 });
    const box = await page.evaluate(() => {
      const t = document.querySelector('.timer-row')!.getBoundingClientRect();
      return {
        input: document.getElementById('answer')!.getBoundingClientRect().bottom <= innerHeight,
        timer: t.bottom <= innerHeight && t.width > 200,
        clock: document.querySelector('.clock')!.getBoundingClientRect().width > 30,
      };
    });
    assert.deepEqual(box, { input: true, timer: true, clock: true }, `prompt ${viewport.width}x${viewport.height}`);
    assert.equal(await page.locator('#marquee').count(), 0, 'the old marquee is gone');
    assert.equal(await horizontalOverflow(page), 0);
    await ctx.close();
  }
});
