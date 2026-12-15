import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { chooseAccess } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { change, privacy, secret } from '../support/shares.ts';
import { locked, unlock } from '../support/unlock.ts';

test('publish a screenshot and unlock the standalone reader over HTTPS', async ({ context, browser }) => {
  expectation(
    'Sign in by email, publish a screenshot, read it as a guest, then require a password for that link.',
  );
  const { page } = await signIn(context, 'standalone');
  const { source, bytes } = await attach(page, 'teal', secret('Release note ' + randomUUID()));
  await chooseAccess(page, 'link');
  const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/shares/uploads'));
  const { slug, url } = await publishImage(page);
  const response = await uploaded;
  privacy(response);
  expect(response.status()).toBe(200);
  expect(new URL(url).protocol).toBe('https:');
  const guest = await browser.newPage();
  await guest.goto(url);
  const image = await guest.locator('#reader-note img').getAttribute('src');
  if (!image) throw Error('Reader did not include the uploaded screenshot');
  const read = async () => {
    const raw = await guest.request.get(url + '/raw', { maxRedirects: 0 });
    const screenshot = await guest.request.get(image, { maxRedirects: 0 });
    for (const response of [raw, screenshot]) {
      privacy(response);
      expect(response.status()).toBe(200);
    }
    expect((await raw.text()) === source).toBe(true);
    expect((await screenshot.body()).equals(bytes)).toBe(true);
  };
  await read();
  await page.goto('/my-shares/' + slug);
  const password = secret('Trial password ' + randomUUID());
  await page.getByLabel('Link password').fill(password);
  await change(page, 'Set password');
  await locked(guest, url);
  const denied = await guest.request.get(image, { maxRedirects: 0 });
  privacy(denied);
  expect(denied.status()).toBe(404);
  expect((await denied.body()).length).toBe(0);
  await unlock(guest, url, password);
  await read();
  observe(
    'Confirmed email and HTTPS. Raw text and uploaded bytes matched before protection and after unlock. Both denied while locked.',
  );
});
