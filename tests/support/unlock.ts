import { expect, type Page } from '@playwright/test';
import { recordSensitive } from './report.ts';
import { privacy } from './shares.ts';
import { runner } from './env.ts';
export async function unlock(page: Page, url: string, password: string, status = 200) {
  recordSensitive('password', password);
  const visit = await page.goto(url);
  expect(visit?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Enter password' })).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill(password);
  const waiting = page.waitForResponse((r) => r.url().endsWith('/unlock'));
  await page.getByRole('button', { name: 'Unlock' }).click();
  const response = await waiting;
  privacy(response);
  expect(response.status()).toBe(status);
  if (status === 429) expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0);
  if (status === 200) {
    await expect(page.locator('#reader-note')).toBeVisible();
    expect(page.url() === url).toBe(true);
    const grants = (await page.context().cookies()).filter((c) => c.name.startsWith('__Host-slip-'));
    for (const grant of grants) recordSensitive('grant', grant.value);
    expect(
      grants.length > 0 &&
        grants.every(
          (c) =>
            c.path === '/' &&
            c.secure &&
            c.httpOnly &&
            c.sameSite === 'Lax' &&
            c.domain === new URL(runner.baseUrl).hostname,
        ),
    ).toBe(true);
  } else await expect(page.getByRole('alert')).not.toBeEmpty();
}
export async function locked(page: Page, url: string) {
  for (const method of ['GET', 'HEAD']) {
    for (const suffix of ['', '/v/1', '/raw', '/v/1/raw']) {
      const r = await page.request.fetch(url + suffix, { method, maxRedirects: 0 });
      privacy(r);
      const raw = suffix.endsWith('/raw');
      expect(r.status()).toBe(raw ? 404 : 200);
      const text = await r.text();
      if (method === 'HEAD' || raw) expect(text.length).toBe(0);
      else
        expect(
          text.includes('Enter password') && !text.includes('reader-note') && !text.includes(new URL(url).pathname),
        ).toBe(true);
    }
  }
}
