import { test, expect, type Page } from '@playwright/test';
import { chooseAccess, openComposer, openLinkSettings } from '../support/composer.ts';
import { runner } from '../support/env.ts';
import { receiver } from '../support/receiver.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';

async function confirm(page: Page, status: number) {
  const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/report'));
  await page.keyboard.press('Enter');
  const reply = await response;
  expect(reply.status()).toBe(status);
  expect(reply.headers()['cache-control']).toContain('no-store');
  expect(reply.headers()['referrer-policy']).toBe('no-referrer');
  expect(reply.headers()['x-robots-tag']).toBe('noindex, nofollow');
  return reply.request();
}

test('a signed-out reader confirms just the displayed public version without scripts', async ({ context, browser }) => {
  expectation('Reading sends nothing. Double submission and reload deliver once. A failed delivery allows retry.');
  const { page } = await signIn(context, 'report');
  await openLinkSettings(page);
  await chooseAccess(page, 'public');
  const first = await attach(page);
  const { slug, url } = await publishImage(page);
  recordSensitive('slug', slug);
  await openComposer(page, '/share/' + slug + '/edit');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const latest = await attach(page, 'orange');
  await publishImage(page);
  observe('Published two public versions with different screenshots in the editor.');
  const guest = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  await receiver({ reset: true, unavailable: false });
  for (const [index, item] of [first, latest].entries()) {
    const version = index + 1;
    await receiver({ expected: { slug, version } });
    await guest.goto(index ? url : url + '/v/1');
    expect((await guest.locator('#reader-note img').getAttribute('alt')) === item.label).toBe(true);
    const report = guest.getByText('Report', { exact: true });
    await expect(report).toBeVisible();
    const button = guest.getByRole('button', { name: 'Confirm report' });
    await expect(button).toBeHidden();
    await report.press('Enter');
    await expect(button).toBeVisible();
    await guest.keyboard.press('Tab');
    await expect(button).toBeFocused();
    expect(await receiver()).toEqual({ attempts: index, received: index, invalid: 0 });
    if (index) {
      await receiver({ unavailable: true });
      await confirm(guest, 503);
      await expect(guest.getByText('Report received')).toHaveCount(0);
      const retry = guest.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeVisible();
      expect(await receiver({ unavailable: false })).toEqual({ attempts: 2, received: 1, invalid: 0 });
      await retry.focus();
    }
    const submitted = await confirm(guest, 303);
    await expect(guest.getByText('Report received').first()).toBeVisible();
    if (!index) {
      const replay = await guest.request.post(submitted.url(), {
        headers: { origin: runner.baseUrl },
        form: Object.fromEntries(new URLSearchParams(submitted.postData()!)),
        maxRedirects: 0,
      });
      expect(replay.status()).toBe(303);
    }
    const refresh = await guest.reload();
    expect(refresh?.request().method()).toBe('GET');
    expect(refresh?.headers()['cache-control']).toContain('no-store');
    expect(refresh?.headers()['referrer-policy']).toBe('no-referrer');
    expect(refresh?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(await receiver()).toEqual({ attempts: index ? 3 : 1, received: version, invalid: 0 });
  }
  observe('One receipt per displayed version. Only slug and version arrived. Retry followed a 503 and reload was GET.');
});
