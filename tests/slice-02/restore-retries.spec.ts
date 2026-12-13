import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { versionCount } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { authenticate, capture, post, track, twoVersions } from '../support/shares.ts';
import { signIn } from '../support/session.ts';
import { underLock } from '../support/race.ts';
import { runner } from '../support/env.ts';

test('lost restore reply, authentication and concurrent retries at quota', async ({ context }) => {
  expectation('History retries the committed request verbatim after sign-in. Only new writes count toward quota.');
  const { page, email } = await signIn(context, 'retryrestore');
  const { shareId, path, url, restore } = await twoVersions(page);
  const requests: any[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/publish')) requests.push(r.postDataJSON());
  });
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Restore version 1' })).toBeVisible();
  await page.route(
    '**/api/publish',
    async (route) => {
      const r = await route.fetch();
      expect(r.status()).toBe(200);
      track((await r.json()).url);
      await route.abort();
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Restore version 1' }).click();
  await expect(page.getByRole('button', { name: /Retry restore/ })).toBeVisible();
  await page.reload();
  await context.clearCookies();
  await page.getByRole('button', { name: /Retry restore/ }).click();
  await authenticate(page, email, 1);
  // The lost write already advanced latest. Wait for the explicit retry itself,
  // since seeing version 3 alone cannot distinguish sign-in from receipt replay.
  const replay = await capture(page, 'publish');
  await page.getByRole('button', { name: /Retry restore/ }).click();
  const response = await replay.promise;
  expect(response.status()).toBe(200);
  const result = await response.json();
  expect(result.replayed && result.version === 3 && result.url === url).toBe(true);
  await expect(page.locator('.metadata')).toContainText('Version 3');
  expect(requests.length).toBe(3);
  expect(requests.every((r) => JSON.stringify(r) === JSON.stringify(requests[0]))).toBe(true);
  expect(await versionCount(shareId)).toBe(3);
  const command = { ...restore, base: 3 };
  const results = await underLock('lock table slip.versions in access exclusive mode', 2, () => [
    post(page, command),
    post(page, command),
  ]);
  expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
  expect(results.every((r) => r.version === 4 && r.url === url)).toBe(true);
  expect((await post(page, { ...command, fromVersion: 2 }, 'publish', 409)).code).toBe('request_reused');
  for (let base = 4; base < runner.publishLimit; base++)
    await post(page, { ...command, base, requestId: randomUUID() });
  expect((await post(page, command)).replayed).toBe(true);
  await post(page, { ...command, base: runner.publishLimit, requestId: randomUUID() }, 'publish', 429);
  observe('Three identical sends, one restore, one concurrent replay, 409 reuse and 429 fresh at limit');
});

test('storage failure and racing edit against restore', async ({ context }) => {
  expectation('Block an unsaved restore, then one writer wins a common base and the loser gets the latest number.');
  const { page } = await signIn(context, 'concurrent');
  const { path, edit, restore, shareId } = await twoVersions(page);
  await page.goto(path);
  const button = page.getByRole('button', { name: 'Restore version 1' });
  await expect(button).toBeVisible();
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw Error('storage unavailable');
    };
  });
  await button.click();
  await expect(page.getByRole('alert')).toContainText('save');
  expect(await versionCount(shareId)).toBe(2);
  const results = await underLock("select id from slip.shares where id='" + shareId + "' for update", 2, () =>
    [restore, { ...edit, base: 2, requestId: randomUUID() }].map((data) =>
      page.request.post('/api/publish', { data, headers: { origin: runner.baseUrl } }),
    ),
  );
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
  for (const r of results) {
    const body = await r.json();
    if (body.url) track(body.url);
    if (r.status() === 409) expect(body.current).toBe(3);
  }
  expect(await versionCount(shareId)).toBe(3);
  observe('Blocked storage kept 2, competing writers returned 200/409 and committed 3');
});
