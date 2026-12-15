import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { workerEnvironment, control, paused } from '../support/worker.ts';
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
  await page.goto(url + '?read');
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

test('an interrupted object worker can be resumed before and after Storage removal', async ({ context }) => {
  expectation(
    'A live deletion lease excludes other workers. Resume both before deletion and after a real Storage response is interrupted.',
  );
  const { page } = await signIn(context, 'worker');
  await attach(page);
  const { slug, shareId } = await publishImage(page);
  await page.goto('/my-shares/' + slug);
  const [image] = await withDatabase(
    (sql) => sql`select object_key from slip.screenshots where share_id=${shareId}`,
  );
  await page.click('#delete');
  await change(page, 'Confirm delete');
  for (const timing of ['delete-request', 'delete-reply']) {
    await control(timing);
    const child = spawn(process.execPath, ['scripts/cleanup-shares.ts'], {
      env: workerEnvironment(),
      stdio: 'ignore',
    });
    const done = once(child, 'exit');
    try {
      await paused();
      await cleanup();
      const [state] = await withDatabase(
        (sql) =>
          sql`select claim is not null claimed,exists(select 1 from storage.objects where name=object_key) stored from slip.object_deletions where object_key=${image.object_key}`,
      );
      expect(state?.claimed && state.stored === (timing === 'delete-request')).toBe(true);
    } finally {
      child.kill('SIGTERM');
      await done;
      await control('release');
    }
    await withDatabase(
      (sql) =>
        sql`update slip.object_deletions set lease_until=slip.policy_now()-interval '1 second' where object_key=${image.object_key}`,
    );
  }
  await cleanup();
  await cleanup();
  expect(
    (await withDatabase((sql) => sql`select 1 from slip.object_deletions where object_key=${image.object_key}`))
      .length,
  ).toBe(0);
  observe(
    'Two real workers stopped at opposite sides of object removal. A second worker skipped each claim and retries emptied the queue.',
  );
});
