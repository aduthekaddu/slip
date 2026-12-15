import { expect, test } from '@playwright/test';
import { openComposer } from '../support/composer.ts';
import { withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { change } from '../support/shares.ts';
import { cleanup } from '../support/worker.ts';

test('a browser can publish and remove its own guest screenshot', async ({ page, browser }) => {
  expectation('A guest can share a screenshot. Only the original browser can manage it. Deletion removes private bytes and retains the slug.');
  await openComposer(page, '/share/guest-image');
  const { bytes } = await attach(page);
  const { url, slug, shareId } = await publishImage(page);
  const fresh = await browser.newPage({ javaScriptEnabled: false });
  try {
    await fresh.goto(url);
    const src = await fresh.locator('#reader-note img').getAttribute('src');
    if (!src) throw Error('No screenshot');
    expect((await (await fresh.request.get(src)).body()).equals(bytes)).toBe(true);
    expect((await fresh.request.get('/my-shares/' + slug)).status()).toBe(404);
    const [image] = await withDatabase(sql =>
      sql`select object_key from slip.screenshots where share_id=${shareId}`);
    await page.goto('/my-shares/' + slug);
    await expect(page.getByRole('button', { name: 'Make private' })).toHaveCount(0);
    await page.click('#delete');
    await change(page, 'Confirm delete');
    expect((await fresh.request.get(src)).status()).toBe(404);
    await cleanup();
    const [row] = await withDatabase(sql =>
      sql`select exists(select from slip.slug_reservations where slug=${slug}) kept,
        exists(select from storage.objects where name=${image.object_key}) stored`);
    expect(row).toEqual({ kept: true, stored: false });
    observe('The signed-out reader got the original bytes, then 404. Cleanup removed the object and kept the reservation.');
  } finally {
    await fresh.close();
  }
});
