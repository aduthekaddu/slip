import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { change } from '../support/shares.ts';
import { withDatabase } from '../support/db.ts';
import { cleanup } from '../support/worker.ts';
test('cancel, confirm, and repeat image cleanup', async ({ context }) => {
  expectation(
    'Deletion denies the next image read, keeps the permanent slug and eventually removes private bytes.',
  );
  const { page } = await signIn(context, 'delete');
  await attach(page);
  const { slug, shareId, url } = await publishImage(page);
  await page.goto(url);
  const src = await page.locator('#reader-note img').getAttribute('src');
  const [image] = await withDatabase(
    (sql) => sql`select object_key from slip.screenshots where share_id=${shareId}`,
  );
  await page.goto('/my-shares/' + slug);
  await page.click('#delete');
  await page.click('#cancel');
  expect((await page.request.get(src!)).status()).toBe(200);
  await page.click('#delete');
  await change(page, 'Confirm delete');
  expect((await page.request.get(src!)).status()).toBe(404);
  await cleanup();
  await cleanup();
  const [row] = await withDatabase(
    (sql) => sql`select exists(select 1 from slip.slug_reservations where slug=${slug}) kept,
 exists(select 1 from slip.shares where id=${shareId}) live,
 exists(select 1 from storage.objects where name=${image.object_key}) stored,
 exists(select 1 from slip.object_deletions where object_key=${image.object_key}) queued`,
  );
  expect(row).toEqual({ kept: true, live: false, stored: false, queued: false });
  observe('Image served after cancel and denied on commit. Repeated cleanup retained only the reservation.');
});
