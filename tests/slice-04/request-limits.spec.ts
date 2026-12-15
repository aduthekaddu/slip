import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { chooseAccess, openComposer } from '../support/composer.ts';
import { accountId, versionCount, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, fixture, publishImage, upload } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { change, post, secret } from '../support/shares.ts';
import { locked, unlock } from '../support/unlock.ts';

async function protect(page: Page, slug: string) {
  const password = secret();
  await page.goto('/my-shares/' + slug);
  await page.getByLabel('Link password').fill(password);
  await change(page, 'Set password');
  return password;
}

test('publish and upload limits follow accounts, unlock limits follow links', async ({
  context,
  browser,
}) => {
  expectation(
    'Allow two of each, refuse a third with 429 and no new version, object or grant. Allow retries after ten minutes.',
  );
  const { page, email } = await signIn(context, 'quota');
  const owner = await accountId(email);
  const create = {
    kind: 'create',
    format: 'plain',
    visibility: 'link',
    slug: randomUUID(),
    source: secret(),
    requestId: randomUUID(),
  };
  const { shareId, url, slug } = await post(page, create);
  const replay = await post(page, create);
  expect(replay.replayed && replay.shareId === shareId && replay.version === 1).toBe(true);
  const edit = { kind: 'edit', format: 'plain', base: 1, shareId, source: secret(), requestId: randomUUID() };
  expect((await post(page, edit)).version).toBe(2);
  const retry = { ...edit, base: 2, source: secret(), requestId: randomUUID() };
  expect((await post(page, retry, 'publish', 429)).code).toBe('rate_limited');
  expect(await versionCount(shareId)).toBe(2);

  const objects = () =>
    withDatabase(async (sql) => {
      const [row] = await sql`select count(*)::int as count from storage.objects`;
      return row.count;
    });
  const before = await objects();
  const file = await fixture();
  await upload(page, file);
  await upload(page, file);
  expect(await objects()).toBe(before + 2);
  const refused = await upload(page, file, {}, 429);
  expect(await objects()).toBe(before + 2);

  const password = await protect(page, slug);
  const grants = () =>
    withDatabase(async (sql) => {
      const [row] = await sql`select count(*)::int as count from slip.link_grants where share_id=${shareId}`;
      return row.count;
    });
  await unlock(await browser.newPage(), url, password);
  await unlock(await browser.newPage(), url, password);
  expect(await grants()).toBe(2);
  const guest = await browser.newPage();
  await unlock(guest, url, password, 429);
  await locked(guest, url);
  expect(await grants()).toBe(2);

  const other = await signIn(await browser.newContext(), 'other-quota');
  await attach(other.page);
  await chooseAccess(other.page, 'link');
  const second = await publishImage(other.page);
  await unlock(guest, second.url, await protect(other.page, second.slug));
  observe(
    'A replay left room for version 2. All three limits returned 429 without extra writes. Another account and link still worked.',
  );

  // Age only this fixture's attempts. Publish and access use different database clocks.
  await withDatabase(async (sql) => {
    await sql`update slip.publish_events set created_at = created_at - interval '11 minutes' where owner_id=${owner}`;
    await sql`update slip.upload_attempts set tried_at = tried_at - interval '11 minutes' where owner_id=${owner}`;
    await sql`update slip.unlock_attempts set tried_at = tried_at - interval '11 minutes'
      where link_id in (select id from slip.links where share_id=${shareId})`;
  });
  await unlock(guest, url, password);
  expect(await grants()).toBe(3);
  await openComposer(page);
  const prior = await objects();
  await upload(page, file, refused);
  expect(await objects()).toBe(prior + 1);
  expect((await post(page, retry)).version).toBe(3);
  expect(await versionCount(shareId)).toBe(3);
  observe(
    'After aging attempt timestamps by 11 minutes, the same requests created one grant, one object and version 3.',
  );
});
