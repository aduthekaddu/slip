import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { withDatabase } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { receiver } from '../support/receiver.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { change, privacy, twoVersions } from '../support/shares.ts';

test('report confirmation checks current public access and version membership', async ({ browser, context }) => {
  expectation('Only live public readers offer Report. Missing and newly ineligible versions give the same denial and no delivery.');
  const { page } = await signIn(context, 'stale-report');
  const { slug, first, latest, url, path, shareId } = await twoVersions(page, 'public');
  recordSensitive('slug', slug);
  const guest = await browser.newPage();
  const author = await context.newPage();
  await receiver({ reset: true, unavailable: false });
  const report = (p: Page) => p.getByText('Report', { exact: true });
  async function noAction(p: Page, address: string) {
    expect((await p.goto(address))?.status()).toBe(200);
    await expect(p.locator('#reader-note')).toBeVisible();
    await expect(report(p)).toHaveCount(0);
  }
  await noAction(page, path);
  const pin = url + '/v/1';
  async function open(p = guest) {
    await p.goto(pin);
    await report(p).click();
    await expect(p.getByRole('button', { name: 'Confirm report' })).toBeVisible();
  }
  await open();
  const form = await guest.locator('form[action$="/report"]').evaluate((element) =>
    Object.fromEntries(new FormData(element as HTMLFormElement).entries()) as Record<string, string>,
  );
  let generic: string | undefined;
  for (const missing of ['/share/' + randomUUID() + '/v/1', url + '/v/3']) {
    const r = await guest.request.post(missing + '/report', {
      headers: { origin: runner.baseUrl }, form, maxRedirects: 0,
    });
    expect(r.status()).toBe(404);
    privacy(r);
    const body = await r.text();
    generic ??= body;
    expect(body === generic && ![slug, first, latest].some((value) => body.includes(value))).toBe(true);
  }
  async function denied(p = guest) {
    const pending = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/report'));
    await p.getByRole('button', { name: 'Confirm report' }).click();
    const r = await pending;
    expect(r.status()).toBe(404);
    expect(r.headers()['cache-control']).toContain('no-store');
    expect(r.headers()['referrer-policy']).toBe('no-referrer');
    expect(r.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(r.headers().location).toBeUndefined();
    expect((await r.text()) === generic).toBe(true);
    expect(await receiver()).toEqual({ attempts: 0, received: 0, invalid: 0 });
  }

  await open(author);
  await change(page, 'Make private');
  await denied();
  await denied(author);
  await noAction(author, pin);
  await change(page, 'Make public');
  await open();
  const link = (await change(page, 'Make link-only')).url;
  await denied();
  await noAction(guest, link);
  await noAction(author, url);
  await change(page, 'Make public');
  await open();
  await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
  await change(page, 'Set expiry');
  await withDatabase((sql) => sql`update slip.shares set expires_at = slip.policy_now() where id = ${shareId}`);
  await denied();
  await change(page, 'Clear expiry');
  await open();
  await change(page, 'Revoke');
  await denied();
  await change(page, 'Reopen');
  await open();
  await page.click('#delete');
  await change(page, 'Confirm delete');
  await denied();
  observe('Missing share and version, private, link-only, expired, revoked and deleted all returned matching 404s with zero attempts.');
});
