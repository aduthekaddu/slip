import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { change, post, twoVersions } from '../support/shares.ts';
import { signInLink, uniqueEmail } from '../support/inbox.ts';
import { withDatabase } from '../support/db.ts';
test('switch a link to private, bind existing accounts and cancel pending invitations', async ({
  context,
  browser,
}) => {
  expectation(
    'A live token retires. Pending removal wins over callback. Existing verified account binds. Leaving private clears recipients.',
  );
  const { page, email } = await signIn(context, 'manage');
  const existing = await signIn(await browser.newContext(), 'joined');
  const pending = uniqueEmail('pending');
  const guest = await browser.newPage();
  const { slug, path, shareId, url, restore } = await twoVersions(page);
  const short = '/share/' + slug;
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Make private' })).toBeVisible();
  await change(page, 'Make private');
  expect((await guest.request.get(url)).status()).toBe(404);
  const action = { shareId, action: 'invite', policyRevision: 1 };
  await post(page, { ...action, email }, 'shares/access', 422);
  await post(page, { ...action, email: 'invalid' }, 'shares/access', 422);
  await post(existing.page, { ...action, email: pending }, 'shares/access', 404);
  await post(guest, { ...action, email: pending }, 'shares/access', 401);
  await post(existing.page, restore, 'publish', 404);
  const invite = async (address: string) => {
    await page.getByLabel('Invite by email').fill(address);
    await change(page, 'Invite');
  };
  await invite(pending);
  await guest.goto(short);
  await guest.locator('#account-signin').click();
  await guest.fill('#email', pending);
  await guest.getByRole('button', { name: 'Send sign-in link' }).click();
  const link = await signInLink(pending);
  expect((await guest.request.get(short)).status()).toBe(404);
  await change(page, 'Remove');
  expect((await guest.goto(link))?.status()).toBe(404);
  await invite(existing.email.toUpperCase());
  expect((await existing.page.request.get(short)).status()).toBe(200);
  await change(page, 'Remove');
  expect((await existing.page.request.get(short)).status()).toBe(404);
  await invite(existing.email);
  await invite(pending);
  expect((await guest.request.get(short)).status()).toBe(200);
  await change(page, 'Revoke');
  expect((await guest.request.get(short)).status()).toBe(404);
  await change(page, 'Reopen');
  expect((await guest.request.get(short)).status()).toBe(200);
  const fresh = await change(page, 'Make link-only');
  expect(fresh.url !== url).toBe(true);
  expect((await guest.request.get(short)).status()).toBe(404);
  expect((await guest.request.get(fresh.url)).status()).toBe(200);
  expect((await withDatabase((sql) => sql`select 1 from slip.invitations where share_id=${shareId}`)).length).toBe(0);
  observe(
    'Pending read and cancelled callback denied, existing and newly confirmed accounts read only while invited. Reopen retained invitations and switching cleared both.',
  );
});
