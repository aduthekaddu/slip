import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { withDatabase } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { underLock } from '../support/race.ts';
import { receiver } from '../support/receiver.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { post, privacy, twoVersions } from '../support/shares.ts';

async function form(page: Page, address: string, version: number) {
  const read = await page.goto(address);
  privacy(read!);
  await page.getByText('Report', { exact: true }).click();
  const form = page.locator('form[action$="/report"]');
  await expect(form).toContainText('private');
  const path = (await form.getAttribute('action'))!;
  expect(path.endsWith('/v/' + version + '/report')).toBe(true);
  const requestId = await form.locator('input[name=requestId]').inputValue();
  recordSensitive('receipt', requestId);
  return { path, requestId };
}

type Form = Awaited<ReturnType<typeof form>>;

async function submit(page: Page, { path, requestId }: Form, peer = false) {
  const response = await page.request.post(path, {
    headers: { origin: runner.baseUrl, ...(peer ? { 'x-test-peer': '1' } : {}) },
    form: { requestId }, maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  const headers = response.headers();
  expect(headers.location === path).toBe(true);
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-robots-tag']).toBe('noindex, nofollow');
  const cookie = (await page.context().cookies(runner.baseUrl + path)).find(c => c.name === 'slip-report');
  expect(cookie?.value === requestId && cookie.path === path && cookie.httpOnly && cookie.secure).toBe(true);
  const receipt = await page.goto(path);
  expect(receipt?.status()).toBe(200);
  privacy(receipt!);
  await expect(page.getByRole('heading', { name: 'Report received' })).toBeVisible();
}

async function reports(shareId: string, version: number, ...forms: Form[]) {
  const rows = await withDatabase(sql => sql`select * from slip.reports where share_id=${shareId}`);
  expect(rows.length).toBe(forms.length);
  for (const { requestId } of forms) {
    const digest = createHash('sha256').update(requestId).digest();
    const row = rows.find(row => row.request_digest.equals(digest));
    expect(Object.keys(row!).sort()).toEqual(['accepted_at', 'request_digest', 'share_id', 'version']);
    expect(row!.version).toBe(version);
    expect(row!.accepted_at).toBeInstanceOf(Date);
  }
}

test('the displayed version survives a publish and retries on two servers', async ({ browser, context }) => {
  expectation('Two copies of a confirmation produce one receipt. A new confirmation adds one report. No outbound delivery.');
  const { page } = await signIn(context, 'queue');
  const { shareId, url, restore, slug } = await twoVersions(page, 'public');
  recordSensitive('slug', slug);
  await receiver({ reset: true });
  const reader = await browser.newPage();
  const other = await browser.newPage();
  const latest = await form(reader, url, 2);
  await post(page, restore);
  await reports(shareId, 2);
  await submit(reader, latest);
  await submit(reader, latest);
  expect((await reader.reload())?.status()).toBe(200);
  await reports(shareId, 2, latest);
  observe('Reading wrote nothing. Two confirmations and refresh after version 3 left one report for version 2.');
  const pin = await form(reader, url + '/v/2', 2);
  await underLock('lock table slip.reports in share mode', 2, () => [
    submit(reader, pin), submit(other, pin, true),
  ]);
  await reports(shareId, 2, latest, pin);
  expect((await receiver()).attempts).toBe(0);
  observe('Two concurrent requests waited in Postgres. Both received the same receipt. One new row and zero outbound attempts.');
});

test('a rolled back confirmation offers the original form for retry', async ({ browser, context }) => {
  expectation('A failed commit returns 503 without a receipt. Try again accepts the original confirmation once.');
  const { page } = await signIn(context, 'rollback');
  const { shareId, url, slug } = await twoVersions(page, 'public');
  recordSensitive('slug', slug);
  const guest = await browser.newPage();
  const original = await form(guest, url, 2);
  await withDatabase(async sql => {
    await sql`alter table slip.reports add constraint reject_test_write check (false) not valid`;
    try {
      const pending = guest.waitForResponse(r => r.request().method() === 'POST');
      await guest.getByRole('button', { name: 'Confirm report' }).click();
      const response = await pending;
      expect(response.status()).toBe(503);
      privacy(response);
      await expect(guest.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(await guest.locator('input[name=requestId]').inputValue() === original.requestId).toBe(true);
      expect((await guest.context().cookies()).some(c => c.name === 'slip-report')).toBe(false);
      expect((await guest.request.get(original.path)).status()).toBe(404);
      await reports(shareId, 2);
    } finally {
      await sql`alter table slip.reports drop constraint reject_test_write`;
    }
  });
  await guest.getByRole('button', { name: 'Try again' }).click();
  await expect(guest.getByRole('heading', { name: 'Report received' })).toBeVisible();
  await reports(shareId, 2, original);
  observe('503, no cookie, unavailable receipt and zero rows. Try again saved one row with the same request digest.');
});

test('losing the reply after commit keeps the confirmation retryable', async ({ browser, context, request }) => {
  expectation('The browser loses the first response. The same confirmation recovers the receipt without a second row.');
  const { page } = await signIn(context, 'lost-report');
  const { shareId, url, slug } = await twoVersions(page, 'public');
  recordSensitive('slug', slug);
  const session = await browser.newContext();
  const guest = await session.newPage();
  const original = await form(guest, url, 2);
  const dropped = Promise.withResolvers<number>();
  await guest.route('**/report', async route => {
    try {
      const submitted = route.request();
      const response = await request.post(submitted.url(), {
        headers: { origin: runner.baseUrl },
        form: Object.fromEntries(new URLSearchParams(submitted.postData()!)),
        maxRedirects: 0,
      });
      await route.abort();
      dropped.resolve(response.status());
    } catch (error) {
      dropped.reject(error);
    }
  }, { times: 1 });
  await guest.getByRole('button', { name: 'Confirm report' }).click({ noWaitAfter: true });
  expect(await dropped.promise).toBe(303);
  await reports(shareId, 2, original);
  expect((await guest.context().cookies()).some(c => c.name === 'slip-report')).toBe(false);
  const retryTab = await session.newPage();
  await submit(retryTab, original);
  await session.close();
  await reports(shareId, 2, original);
  observe('The committed 303 never reached the browser. Retrying the same form recovered a 200 receipt with one row.');
});
