import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { change, matrix, post, twoVersions } from '../support/shares.ts';
import { signIn } from '../support/session.ts';
import { withDatabase } from '../support/db.ts';

test('replace and switch links, never replay a different destination', async ({ browser, context }) => {
  expectation(
    'Retired tokens stop on the next request. Stale actions conflict. Receipts cannot recover a different URL.',
  );
  const { page } = await signIn(context, 'access');
  const { slug, shareId, path, create, edit, restore, url, first } = await twoVersions(page);
  const guest = await browser.newPage(),
    foreign = await browser.newContext();
  const { page: other } = await signIn(foreign, 'access-other');
  const pages = [page, guest, other];
  await post(page, restore);
  const versions = () =>
    withDatabase((sql) => sql`select number,published_at from slip.versions where share_id=${shareId} order by number`);
  const before = await versions();
  await matrix(pages, slug, url, 'link', first);
  await page.goto(path);
  const stale = await context.newPage();
  await stale.goto(path);
  await expect(page.getByRole('button', { name: 'Replace link' })).toBeVisible();
  const replaced = await change(page, 'Replace link');
  expect(replaced.url !== url).toBe(true);
  await matrix(pages, slug, replaced.url, 'link', first);
  await matrix(pages, slug, url, 'retired', first);
  const conflict = stale.waitForResponse((r) => r.url().endsWith('/api/shares/access'));
  await stale.getByRole('button', { name: 'Revoke', exact: true }).click();
  expect((await conflict).status()).toBe(409);
  await expect(stale.locator('[data-revision]')).toHaveAttribute('data-revision', '1');
  await change(page, 'Make public');
  await matrix(pages, slug, replaced.url, 'public', first);
  await matrix(pages, slug, url, 'public', first);
  const next = await change(page, 'Make link-only');
  expect(next.url !== url && next.url !== replaced.url).toBe(true);
  await matrix(pages, slug, next.url, 'link', first);
  await matrix(pages, slug, replaced.url, 'retired', first);
  for (const request of [create, edit, restore]) {
    const receipt = await post(page, request);
    expect(receipt.replayed && receipt.url === null).toBe(true);
  }
  for (const fields of [
    { action: 'replace-link' },
    { action: 'visibility', visibility: 'public' },
    { action: 'set-expiry', expiresAt: new Date(Date.now() + 86400000).toISOString() },
    { action: 'clear-expiry' },
    { action: 'revoke' },
    { action: 'reopen' },
    { action: 'delete', base: 3, confirmSlug: slug },
  ])
    for (const visitor of [guest, other]) {
      await post(visitor, { shareId, policyRevision: 3, ...fields }, 'shares/access', visitor === guest ? 401 : 404);
    }
  await post(page, { shareId, policyRevision: 3, action: 'revoke', extra: randomUUID() }, 'shares/access', 400);
  expect(await versions()).toEqual(before);
  observe('Three policy changes, stale 409, 14 management denials, no receipt URLs or version changes');
  await guest.close();
  await foreign.close();
});
