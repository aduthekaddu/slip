import { test, expect } from '@playwright/test';
import { signIn } from '../support/session.ts';
import { expectation, observe } from '../support/report.ts';
import { change, post, twoVersions, secret } from '../support/shares.ts';
import { locked, unlock } from '../support/unlock.ts';
import { withDatabase } from '../support/db.ts';
test.use({ timezoneId: 'UTC' });
test('grants have a fixed one-hour lifetime and follow link policy revisions', async ({ browser, context }) => {
  expectation(
    'Server denies at equality, after password changes and link transitions. Reopen and replacement retain the password. Leaving link-only clears it.',
  );
  const { page } = await signIn(context, 'lifetime');
  const { url, path, create, latest } = await twoVersions(page);
  const guest = await browser.newPage();
  const start = Date.UTC(2036, 0, 1);
  const clock = (ms: number) =>
    withDatabase((sql) =>
      sql.unsafe(
        `create or replace function slip.policy_now() returns timestamptz language sql stable as $$select '${new Date(start + ms).toISOString()}'::timestamptz$$`,
      ),
    );
  await page.goto(path);
  await expect(page.getByLabel('Link password')).toBeVisible();
  const set = async (p: string) => {
    await page.getByLabel('Link password').fill(p);
    await change(page, 'Set password');
  };
  const password = secret(),
    next = secret();
  const live = async (link: string) =>
    expect((await (await guest.request.get(link + '/raw')).text()) === latest).toBe(true);
  const gone = async (link: string) => expect((await guest.request.get(link)).status()).toBe(404);
  try {
    await clock(0);
    await set(password);
    await unlock(guest, url, password);
    await clock(3599999);
    await live(url);
    await clock(3600000);
    await locked(guest, url);
    await clock(3600001);
    await locked(guest, url);
    await unlock(guest, url, password);
    await set(next);
    await locked(guest, url);
    await unlock(guest, url, next);
    await change(page, 'Remove password');
    await live(url);
    await set(next);
    await locked(guest, url);
    const replaced = await change(page, 'Replace link');
    await gone(url);
    await locked(guest, replaced.url);
    await unlock(guest, replaced.url, next);
    await page.getByLabel('Expiry', { exact: true }).fill('2036-01-01T01:30');
    await change(page, 'Set expiry');
    await clock(5400000);
    await gone(replaced.url);
    await change(page, 'Clear expiry');
    await locked(guest, replaced.url);
    await change(page, 'Revoke');
    await gone(replaced.url);
    const reopened = await change(page, 'Reopen');
    await gone(replaced.url);
    await locked(guest, reopened.url);
    await unlock(guest, reopened.url, next);
    await change(page, 'Make public');
    await gone(reopened.url);
    const fresh = await change(page, 'Make link-only');
    await live(fresh.url);
    expect((await post(page, create)).url).toBeNull();
    await expect(page.locator('.versions a')).toHaveCount(2);
    observe(
      'Allowed at 3599999 ms, locked at 3600000 and later. Changed, removed, replaced, expired, cleared, revoked, reopened and ordinary link verified. Two versions.',
    );
  } finally {
    await withDatabase((sql) =>
      sql.unsafe(
        'create or replace function slip.policy_now() returns timestamptz language sql stable as $$select statement_timestamp()$$',
      ),
    );
  }
});
