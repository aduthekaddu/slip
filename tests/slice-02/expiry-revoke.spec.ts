import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { change, matrix, post, secret, twoVersions } from '../support/shares.ts';
import { signIn } from '../support/session.ts';
import { withDatabase } from '../support/db.ts';
import { noteBox, openComposer, publishAndWait } from '../support/composer.ts';

test.use({ timezoneId: 'UTC' });
test('expiry boundary and revocation are independent, disabled owner writes stay disabled', async ({
  browser,
  context,
}) => {
  expectation(
    'Deny at equality, preserve a link on expiry, rotate after revoke and allow owner-only changes while off.',
  );
  const { page } = await signIn(context, 'expiry');
  const guest = await browser.newPage();
  const { slug, shareId, url, first, latest, path } = await twoVersions(page);
  const when = Date.UTC(2036, 5, 1, 15);
  const clock = (offset: number) =>
    withDatabase((sql) =>
      sql.unsafe(
        `create or replace function slip.policy_now() returns timestamptz language sql stable as $$select '${new Date(when + offset).toISOString()}'::timestamptz$$`,
      ),
    );
  const check = (link: string, mode: 'link' | 'off', source = latest) =>
    matrix([page, guest], slug, link, mode, source, first);
  await page.goto(path);
  await expect(page.getByLabel('Expiry', { exact: true })).toBeVisible();
  try {
    await post(
      page,
      { shareId, action: 'set-expiry', policyRevision: 0, expiresAt: '2001-01-01T00:00:00.000Z' },
      'shares/access',
      422,
    );
    await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
    await change(page, 'Set expiry');
    await clock(-1);
    await check(url, 'link');
    await clock(0);
    await check(url, 'off');
    await clock(1);
    await check(url, 'off');
    await page.reload();
    await expect(page.locator('main')).toContainText('Expired');
    await change(page, 'Clear expiry');
    await check(url, 'link');
    await change(page, 'Revoke');
    await check(url, 'off');
    await clock(-60000);
    await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
    await change(page, 'Set expiry');
    await clock(1);
    await change(page, 'Reopen');
    await check(url, 'off');
    await change(page, 'Clear expiry');
    const active = (await post(page, { shareId }, 'shares/link')).url;
    expect(active !== url).toBe(true);
    await check(active, 'link');
    await clock(-60000);
    await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
    await change(page, 'Set expiry');
    await change(page, 'Revoke');
    await clock(1);
    await change(page, 'Clear expiry');
    await check(active, 'off');
    await post(page, { shareId }, 'shares/link', 404);
    await openComposer(page, '/share/' + slug + '/edit');
    await expect(page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/my-shares/' + slug);
    await noteBox(page).fill(secret());
    expect((await publishAndWait(page)).body).toMatchObject({ version: 3, url: null });
    await expect(page.locator('#issued')).toBeVisible();
    await expect(page.locator('#open-link')).toBeHidden();
    await page.goto(path);
    await expect(page.getByText('Raw', { exact: true })).toHaveCount(0);
    const restore = { kind: 'restore', shareId, base: 3, fromVersion: 1, requestId: randomUUID() };
    expect((await post(page, restore)).url).toBeNull();
    await check(active, 'off');
    await page.reload();
    const reopened = await change(page, 'Reopen');
    expect(reopened.url !== active).toBe(true);
    await check(reopened.url, 'link', first);
    expect((await post(page, restore)).url).toBeNull();
    observe('Boundary -1/0/+1 ms, both clearing orders, disabled edit and restore, fresh link and null replay');
  } finally {
    await withDatabase(
      (sql) =>
        sql`create or replace function slip.policy_now() returns timestamptz language sql stable as $$select statement_timestamp()$$`,
    );
    await guest.close();
  }
});

test('a public note stops serving all versions, including clipboard fetches, when revoked', async ({
  browser,
  context,
  baseURL,
}) => {
  expectation(
    'Disabled public pins, raw and latest are denied even to owners. An open reader refuses to copy missing bytes.',
  );
  const { page } = await signIn(context, 'public-off');
  const { slug, path, url, latest, first, shareId, create } = await twoVersions(page, 'public');
  const guest = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  const foreign = await browser.newContext();
  const other = await signIn(foreign, 'off-other');
  const token = baseURL + '/l/' + 'y'.repeat(32);
  await guest.goto(url);
  await guest.evaluate(() => navigator.clipboard.writeText('untouched'));
  await page.goto(path);
  await change(page, 'Revoke');
  await matrix([page, guest, other.page], slug, token, 'off', latest, first);
  await guest.getByRole('button', { name: 'Copy text' }).click();
  await expect(guest.locator('#announce')).toContainText('Couldn’t load');
  expect(await guest.evaluate(() => navigator.clipboard.readText())).toBe('untouched');
  expect((await post(page, create)).url).toBeNull();
  await change(page, 'Make link-only');
  await post(page, { shareId }, 'shares/link', 404);
  await matrix([page, guest, other.page], slug, token, 'off', latest, first);
  const fresh = await change(page, 'Reopen');
  await matrix([page, guest, other.page], slug, fresh.url, 'link', latest, first);
  expect((await post(page, create)).url).toBeNull();
  observe(
    'Revoked public access 404, clipboard unchanged, visibility stayed disabled until reopen, old receipt withheld',
  );
  await foreign.close();
  await guest.close();
});
