import { test, expect } from '@playwright/test';
import { openComposer, openSignIn, publishButton, waitForSaved } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage, alt, fixture } from '../support/screens.ts';
import { authenticate } from '../support/shares.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { withDatabase } from '../support/db.ts';
for (const lost of [false, true])
  test('retry upload ' + (lost ? 'after acceptance' : 'before delivery'), async ({ page }) => {
    expectation('File-only publish survives interrupted upload or lost reply. One object and one version.');
    await openComposer(page);
    const { label, bytes } = await attach(page, 'teal', '');
    await openSignIn(page);
    await authenticate(page, uniqueEmail('upload'));
    await page.route(
      '**/api/shares/uploads',
      async (route) => {
        if (lost) expect((await route.fetch()).status()).toBe(200);
        await route.abort();
      },
      { times: 1 },
    );
    await publishButton(page).click();
    await expect(page.locator('#alert')).not.toBeEmpty();
    await openComposer(page);
    expect((await alt(page).inputValue()) === label).toBe(true);
    const share = await publishImage(page);
    expect(share.version).toBe(1);
    await page.goto(share.url + '?read');
    const src = await page.locator('#reader-note img').getAttribute('src');
    expect((await (await page.request.get(src!)).body()).equals(bytes)).toBe(true);
    const rows = await withDatabase(
      (sql) =>
        sql`select 1 from slip.screenshots i join storage.objects o on i.object_key=o.name where share_id=${share.shareId}`,
    );
    expect(rows.length).toBe(1);
    observe('Retried from a saved file. Exactly one version, one stored image and matching reader bytes.');
  });

test('a guest publishes just a screenshot from the mobile editor', async ({ browser }) => {
  expectation('Attach without opening settings. Reload the local draft, publish once and open the copied image in another browser.');
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const reader = await browser.newPage();
  try {
    const path = '/share/mobile-image';
    await openComposer(page, path);
    await expect(page.locator('#link-settings')).toBeHidden();
    await expect(page.locator('.picker')).toBeInViewport();
    const file = await fixture();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.picker').tap();
    await (await chooser).setFiles(file);
    await alt(page).fill('Lake');
    await waitForSaved(page);
    await page.reload();
    await expect(alt(page)).toHaveValue('Lake');
    expect((await reader.request.get(path)).status()).toBe(404);
    const share = await publishImage(page);
    expect(share.version).toBe(1);
    await expect(page.getByRole('img', { name: 'Lake' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove' })).toBeHidden();
    await page.getByRole('button', { name: 'Copy share link' }).tap();
    await expect(page.locator('#announce')).toContainText('Copied');
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url === share.url).toBe(true);
    await reader.goto(url);
    const image = reader.getByRole('img', { name: 'Lake' });
    await expect(image).toBeVisible();
    const src = await image.getAttribute('src');
    expect((await (await reader.request.get(src!)).body()).equals(file.buffer)).toBe(true);
    observe('Picker and alt text survived reload. The address returned 404 until Publish. The copied link served the original bytes.');
  } finally {
    await reader.close();
    await page.close();
  }
});
