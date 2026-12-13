import { expect, test, type Page, type Route } from '@playwright/test';
import { chooseAccess, noteBox, openLinkSettings, publishButton, waitForSaved } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { fixture, pick, publishImage } from '../support/screens.ts';
import { cloneSession, signIn } from '../support/session.ts';
import { secret } from '../support/shares.ts';

const sizes = [[960, 480], [320, 360], [1280, 640]] as const;
type View = 'reader' | 'editor';

async function compose(page: Page, images: boolean) {
  const note = noteBox(page);
  await note.fill(secret());
  await note.press('Tab');
  await expect(page.getByRole('button', { name: /link settings/i })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(publishButton(page)).toBeFocused();
  await expect(publishButton(page)).toBeInViewport();
  await expect(publishButton(page)).not.toHaveCSS('outline-style', 'none');
  await expect(publishButton(page)).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  await openLinkSettings(page);
  await chooseAccess(page, 'public');

  const line = secret() + '...\n';
  if (!images) {
    await note.fill(line.repeat(2250));
    expect((await note.inputValue()).length).toBe(90_000);
  } else {
    await note.fill(line);
    await note.press('Control+End');
    for (const [index, [width, height]] of sizes.entries()) {
      const file = fixture('teal', width, height);
      if (index === 0) {
        await page.evaluate(async bytes => {
          const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        }, Array.from((await file).buffer));
        await note.press('Control+v');
      } else {
        await pick(page, file);
      }
      await expect(page.locator('#attachments img')).toHaveCount(index + 1);
      await page.keyboard.insertText(line.repeat(100));
    }
  }
  const source = await note.inputValue();
  await waitForSaved(page);
  const { url } = await publishImage(page);
  return { source, url, text: source.replace(/!\[\]\(slip:\d+\)/g, '') };
}

// Use the first frame after a paint opportunity as a local estimate. Neither
// this nor the sum of layout shifts in this short window measures field vitals.
async function measure(page: Page, view: View, note: Awaited<ReturnType<typeof compose>>) {
  const editor = view === 'editor';
  const expected = editor ? note.source : note.text;
  await page.addInitScript(({ editor, length }) => {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) performance.mark('shift', { detail: shift.value });
      }
    }).observe({ type: 'layout-shift', buffered: true });
    function checkText() {
      const el = document.querySelector<HTMLElement>(editor ? '#note' : '#reader-note');
      const text = el instanceof HTMLTextAreaElement ? el.value : el?.textContent;
      if (el?.checkVisibility({ visibilityProperty: true }) && text?.length === length) {
        requestAnimationFrame(() => performance.mark('text-frame'));
      } else requestAnimationFrame(checkText);
    }
    requestAnimationFrame(checkText);
  }, { editor, length: expected.length });
  expect((await page.goto(note.url + (editor ? '/edit' : '')))?.status()).toBe(200);
  const box = noteBox(page);
  expect((editor ? await box.inputValue() : await page.locator('#reader-note').textContent()) === expected).toBe(true);
  await page.waitForFunction(() => performance.getEntriesByName('text-frame').length > 0);
  if (editor) {
    await expect(box).toBeEditable();
    await box.press('Control+Home');
    await box.press('Shift+ArrowRight');
    await box.evaluate(el => el.addEventListener('keydown', event => {
      performance.mark('keydown', { startTime: event.timeStamp });
      requestAnimationFrame(() => requestAnimationFrame(() => performance.measure('key-frame', 'keydown')));
    }, { once: true }));
    await box.press('z');
    await page.waitForFunction(() => performance.getEntriesByName('key-frame').length > 0);
    expect((await box.inputValue()) === 'z' + expected.slice(1)).toBe(true);
  }
  const sample = await page.evaluate(() => ({
    text: performance.getEntriesByName('text-frame')[0]!.startTime,
    key: performance.getEntriesByName('key-frame')[0]?.duration,
    shift: performance.getEntriesByName('shift').reduce((sum, entry) => sum + (entry as PerformanceMark).detail, 0),
  }));
  if (editor) {
    await waitForSaved(page);
    await page.reload();
    await waitForSaved(page);
    expect((await box.inputValue()) === 'z' + expected.slice(1)).toBe(true);
  }
  return sample;
}

async function heldImages(page: Page, view: View, url: string) {
  const editor = view === 'editor';
  const held = new Map<string, Route>();
  await page.route('**/images/*', route => { held.set(route.request().url(), route); });
  await page.goto(url + (editor ? '/edit' : ''), { waitUntil: 'domcontentloaded' });
  const images = page.locator(editor ? '#attachments img' : '#reader-note img');
  await expect(images).toHaveCount(sizes.length);
  let movement = 0;
  for (const [index, size] of sizes.entries()) {
    const image = images.nth(index);
    if (!editor && index > 0) await expect(image).toHaveAttribute('loading', 'lazy');
    await image.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const src = await image.evaluate((el: HTMLImageElement) => el.src);
    await expect.poll(() => held.has(src)).toBe(true);
    const positions = () => image.evaluate((el: HTMLImageElement) => {
      const box = el.getBoundingClientRect();
      const next = document.createRange();
      next.selectNodeContents(el.nextSibling!);
      const text = next.getClientRects()[0]!;
      return [scrollY, box.x, box.y, box.width, box.height, text.x, text.y];
    });
    const before = await positions();
    expect(before[3]).toBeGreaterThan(0);
    expect(before[4]).toBeGreaterThan(0);
    await held.get(src)!.continue();
    expect(await image.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      return [el.naturalWidth, el.naturalHeight];
    })).toEqual(size);
    const after = await positions();
    movement = Math.max(movement, ...after.map((n, i) => Math.abs(n - before[i]!)));
    expect(movement).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  observe(view + ' maximum movement after three image decodes in CSS pixels ' + movement);
}

function range(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  return [sorted[1], sorted[0], sorted[2]].map(n => Number(n!.toFixed(4)));
}

for (const width of [375, 1366]) {
  test('reader and editor at ' + width + 'px', async ({ browser }) => {
    expectation('Measure three fresh loads per view and fixture. Keep keyboard order, saved edits and image positions within one CSS pixel.');
    const viewport = { width, height: width === 375 ? 812 : 850 };
    for (const images of [false, true]) {
      const owner = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
      try {
        const { page } = await signIn(owner, 'layout');
        const note = await compose(page, images);
        const plain = await browser.newPage({ viewport, javaScriptEnabled: false });
        await plain.goto(note.url);
        expect((await plain.locator('#reader-note').textContent()) === note.text).toBe(true);
        expect(await plain.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await plain.close();
        for (const view of ['reader', 'editor'] as const) {
          const fresh = async () => {
            const trial = await browser.newPage({ viewport });
            if (view === 'editor') await cloneSession(owner, trial.context());
            return trial;
          };
          const samples = [];
          for (let run = 0; run < 3; run++) {
            const trial = await fresh();
            samples.push(await measure(trial, view, note));
            await trial.close();
          }
          observe(JSON.stringify({
            width, view, fixture: images ? 'images' : 'long', chromium: browser.version(),
            runs: samples.length, order: 'median,min,max',
            textMs: range(samples.map(s => s.text)), shift: range(samples.map(s => s.shift)),
            keyMs: view === 'editor' ? range(samples.map(s => s.key!)) : undefined,
          }));
          if (images) {
            const delayed = await fresh();
            await heldImages(delayed, view, note.url);
            await delayed.close();
          }
        }
      } finally {
        await owner.close();
      }
    }
  });
}
