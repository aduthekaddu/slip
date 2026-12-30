import { expect, test } from '@playwright/test';
import { accessRadio, chooseAccess, enterSlug, noteBox, openComposer, openLinkSettings, publishButton, slugBox } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

for (const slug of ['1000', 'kaddu']) {
  test('quick share at /share/' + slug, async ({ page, browser, baseURL }) => {
    expectation('Opening a short address starts a new draft. Only Publish creates the public note.');
    recordSensitive('note', 'Meet at the park.');
    const path = '/share/' + slug;
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(noteBox(page)).toBeVisible({ timeout: 2000 });
    await expect(page.locator('#settings-toggle')).toBeEnabled();
    await expect(publishButton(page)).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: 'Autosave' })).toHaveCount(0);
    await openLinkSettings(page);
    await expect(slugBox(page)).toHaveValue(slug);
    await expect(accessRadio(page, 'public')).toBeChecked();
    await noteBox(page).fill('Meet at the park.');
    const fresh = await browser.newPage();
    try {
      expect((await fresh.goto(path))?.status()).toBe(404);
      await publishButton(page).click();
      await expect(page.locator('#issued-url')).toHaveValue(baseURL + path);
      expect((await fresh.reload())?.status()).toBe(200);
      await expect(fresh.locator('main')).toContainText('Meet at the park.');
      await expect(noteBox(fresh)).toHaveCount(0);
      await expect(fresh.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
      expect((await fresh.goto(path + '/edit'))?.status()).toBe(404);
      // The activated form must not load a second editor script.
      expect(await page.locator('main script[type="module"]').count()).toBe(0);
      observe('The fresh browser saw 404 before Publish, 200 after it, and 404 on Edit.');
    } finally {
      await fresh.close();
    }
  });
}

test('home starts public', async ({ page }) => {
  expectation('A new home draft starts Public.');
  await openComposer(page);
  await expect(page.locator('#access-label')).toHaveText('Public', { timeout: 1500 });
  observe('Public appeared before opening settings.');
});

test('explicit public publish needs no email', async ({ page, baseURL }) => {
  expectation('Choosing Public issues the chosen URL without email.');
  await openComposer(page);
  await enterSlug(page, 'quick-public');
  await chooseAccess(page, 'public');
  await noteBox(page).fill('A short note');
  await publishButton(page).click();
  await expect(page.locator('#signin-panel')).toBeHidden();
  await expect(page.locator('#issued-url')).toHaveValue(baseURL + '/share/quick-public', { timeout: 2500 });
  observe('Publish issued the short URL while signed out.');
});

for (const width of [1366, 375]) {
  test('writing column at ' + width, async ({ page }) => {
    expectation('Header, copy, editor, settings and Publish share the same column.');
    await page.setViewportSize({ width, height: 812 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light', reducedMotion: 'reduce' });
    await openComposer(page);
    await noteBox(page).fill('Saturday walk\n\nMeet by the old bridge at ten.');
    await enterSlug(page, '1000');
    await expect(page.locator('#status')).toContainText('Saved');
    if (process.env.SLIP_PROOF) await page.screenshot({ path: process.env.SLIP_PROOF + '-' + width + '.png', fullPage: true });
    await slugBox(page).fill('w'.repeat(64));
    await expect(page.locator('#slug-hint')).toContainText('w'.repeat(64));
    const positions = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const note = box('#note');
      return {
        left: Math.round(box('.wordmark').left - note.left),
        right: Math.round(box('#theme-toggle').right - note.right),
        actions: box('#copy-text').top >= box('#theme-toggle').bottom &&
          box('#copy-text').left >= box('.picker').right && box('#copy-text').right <= note.right,
        publish: Math.round(box('#publish').right - note.right),
        settings: Math.round(box('#link-settings').left - note.left),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    if (width === 375) {
      await page.setViewportSize({ width: 320, height: 640 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow, 'the sheet still fits the narrowest layout').toBe(0);
      const copy = await page.locator('#copy-text').boundingBox();
      const picker = await page.locator('.picker').boundingBox();
      expect(copy!.y).toBe(picker!.y);
      observe('Settings and a 64-character address fit at 320 px. The picker and Copy text stayed on one row.');
    }
    observe(JSON.stringify(positions));
    expect(positions).toEqual({ left: 0, right: 0, actions: true, publish: 0, settings: 0, overflow: 0 });
  });
}
