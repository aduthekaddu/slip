import { test, expect } from '@playwright/test';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { openComposer } from '../support/composer.ts';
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
