import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { accountId, claimSlug, versionCount } from '../support/db.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { expectation, observe } from '../support/report.ts';
import { authenticate, post, privacy, secret } from '../support/shares.ts';
import { signIn } from '../support/session.ts';
import { noteBox } from '../support/composer.ts';

test('sign in without a draft, list, search, preview and recover a pin', async ({ browser, page, context }) => {
  expectation('My shares is owner scoped before search and pagination. Owner can copy an active pin.');
  await page.goto('/');
  const library = page.getByRole('link', { name: 'My shares' });
  await expect(library).toBeVisible();
  await library.click();
  const email = uniqueEmail('library');
  await authenticate(page, email);
  await expect(page.locator('main')).toContainText('No shares yet');
  const owner = await accountId(email);
  const prefix = randomUUID().slice(0, 8);
  const slug = prefix + '-mine',
    source = secret();
  for (let i = 0; i < 20; i++) await claimSlug(owner, 'extra-' + i + '-' + prefix);
  const { shareId, url } = await post(page, {
    kind: 'create',
    slug,
    visibility: 'link',
    requestId: randomUUID(),
    source,
  });
  const stranger = await browser.newContext();
  const { page: other } = await signIn(stranger, 'stranger');
  await post(other, {
    kind: 'create',
    slug: prefix + '-other',
    visibility: 'public',
    requestId: randomUUID(),
    source: secret(),
  });
  await page.reload();
  await expect(page.locator('main time')).toHaveCount(20);
  await expect(page.locator('main time').first()).toHaveAttribute('datetime', /^\d{4}-/);
  await expect(page.getByRole('link', { name: 'History' }).first()).toHaveAttribute('href', '/my-shares/' + slug);
  await page.getByRole('link', { name: 'Next' }).click();
  await expect(page.locator('main time')).toHaveCount(1);
  await page.getByRole('searchbox').fill((prefix + '-').toUpperCase());
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.locator('main time')).toHaveCount(1);
  await expect(page.locator('main')).toContainText('Link-only');
  expect((await page.content()).includes(source)).toBe(false);
  expect((await page.content()).includes(new URL(url).pathname.slice(3))).toBe(false);
  await other.goto('/my-shares?q=' + prefix);
  await expect(other.locator('main')).not.toContainText(slug);
  await other.goto('/my-shares?q=%25');
  await expect(other.locator('main')).toContainText('No matches');
  const guest = await browser.newPage();
  for (const visitor of [guest, other]) {
    for (const path of ['/my-shares/' + slug, '/share/' + slug + '/edit']) {
      const r = await visitor.request.get(path, { maxRedirects: 0 });
      privacy(r);
      expect(r.status()).toBe(404);
      expect((await r.text()).includes(source)).toBe(false);
    }
    await post(visitor, { shareId, number: 1 }, 'shares/link', visitor === guest ? 401 : 404);
    await post(
      visitor,
      { kind: 'edit', shareId, source: secret(), base: 1, requestId: randomUUID() },
      'publish',
      visitor === guest ? 401 : 404,
    );
  }
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.locator('#reader-note')).toHaveText(source);
  for (const path of ['/my-shares/' + slug, '/share/' + slug]) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Copy version link' }).click();
    await expect
      .poll(async () => (await page.evaluate(() => navigator.clipboard.readText())) === url + '/v/1')
      .toBe(true);
    await guest.goto(await page.evaluate(() => navigator.clipboard.readText()));
    await expect(guest.locator('#reader-note')).toHaveText(source);
  }
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(noteBox(page)).toHaveValue(source);
  expect(await versionCount(shareId)).toBe(1);
  observe('20 + 1 rows, literal search, no foreign detail or writes, selected link opened anonymously');
  await stranger.close();
  await guest.close();
});
