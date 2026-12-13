import { test, expect } from '@playwright/test';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { openComposer, noteBox } from '../support/composer.ts';
import { authenticate, post, track, change, secret } from '../support/shares.ts';
import { withDatabase } from '../support/db.ts';
import { unlock } from '../support/unlock.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { cleanup } from '../support/worker.ts';
test('upgrade a Markdown share and replay the old link before adding images', async ({
  page,
  baseURL,
  browser,
}) => {
  expectation(
    'An existing Markdown edit, URL and quota survive upgrade. Attach, protect, invite, restore and delete from the same history.',
  );
  await openComposer(page);
  await expect(page.getByLabel('Add screenshot')).toBeAttached({ timeout: 2000 });
  const { email, owner, pending, edit, token } = JSON.parse(process.env.SLIP_UPGRADE_FIXTURE!);
  const url = baseURL + '/l/' + token;
  track(url);
  for (const value of [email, pending.source, edit.source]) recordSensitive('legacy fixture', value);
  expect((await (await page.request.get(url + '/raw')).text()) === edit.source).toBe(true);
  await page.goto('/my-shares');
  await authenticate(page, email);
  expect((await post(page, pending)).url === url).toBe(true);
  expect((await post(page, edit)).replayed).toBe(true);
  expect(
    (await withDatabase((sql) => sql`select 1 from slip.publish_events where owner_id=${owner}`)).length,
  ).toBe(2);
  // Restore a pre-03 editor record whose successful edit reply went missing.
  await page.evaluate(
    async ({ owner, edit }) => {
      const { requestId, ...payload } = edit;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('slip', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction('drafts', 'readwrite');
      tx.objectStore('drafts').put({
        key: 'share:' + edit.shareId,
        base: edit.base,
        source: edit.source,
        format: 'markdown',
        slug: '',
        visibility: 'link',
        savedAt: Date.now(),
        pending: { requestId, expectedAccount: owner, payload },
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    { owner, edit },
  );
  await openComposer(page, '/share/' + pending.slug + '/edit');
  expect((await noteBox(page).inputValue()) === edit.source).toBe(true);
  const replay = await publishImage(page);
  expect(replay.url === url && replay.replayed && replay.version === 2).toBe(true);
  await openComposer(page, '/share/' + pending.slug + '/edit');
  await attach(page);
  expect((await publishImage(page)).version).toBe(3);
  await page.goto('/my-shares/' + pending.slug + '?version=2');
  const password = secret();
  await page.getByLabel('Link password').fill(password);
  await change(page, 'Set password');
  await unlock(await browser.newPage(), url, password);
  await change(page, 'Make private');
  await page.getByLabel('Invite by email').fill(uniqueEmail('upgrade'));
  await change(page, 'Invite');
  await page.locator('#restore').click();
  await expect(page.locator('#history')).toHaveAttribute('data-base', '4');
  await page.click('#delete');
  await change(page, 'Confirm delete');
  await cleanup();
  observe(
    'Original link, Markdown receipt, quota and source preserved. Replayed without new events, then published, protected, invited, restored and cleaned up.',
  );
});
