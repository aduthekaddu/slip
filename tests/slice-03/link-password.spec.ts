import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { change, post, twoVersions, secret } from '../support/shares.ts';
import { locked, unlock } from '../support/unlock.ts';
import { randomUUID } from 'node:crypto';
test('unlock one protected pin without an account and keep separate grants', async ({ context, browser }) => {
  expectation(
    'Password entry is required even for a signed-in owner using a token. At two attempts further requests get 429. Independent cookies unlock two links.',
  );
  const { page } = await signIn(context, 'protected');
  const visitor = await browser.newPage();
  const a = await twoVersions(page),
    b = await twoVersions(page);
  const password = secret(' ' + randomUUID() + ' ');
  await page.goto(a.path);
  await expect(page.getByLabel('Link password')).toBeVisible();
  for (const invalid of ['', 'é'.repeat(129)])
    await post(
      page,
      { shareId: a.shareId, policyRevision: 0, action: 'set-password', password: invalid },
      'shares/access',
      422,
    );
  const set = async (share: typeof a) => {
    await page.goto(share.path);
    await page.getByLabel('Link password').fill(password);
    await change(page, 'Set password');
    expect((await page.getByLabel('Link password').inputValue()).length).toBe(0);
    await locked(page, share.url);
    await locked(visitor, share.url);
  };
  await set(a);
  await unlock(visitor, a.url, password.trim(), 403);
  await unlock(visitor, a.url, password, 200);
  await unlock(await browser.newPage(), a.url, password, 429);
  await set(b);
  await unlock(visitor, b.url + '/v/1', password);
  for (const item of [a, b]) {
    expect((await (await visitor.request.get(item.url + '/raw')).text()) === item.latest).toBe(true);
    await locked(await browser.newPage(), item.url);
  }
  expect((await visitor.context().cookies()).filter((c) => c.name.startsWith('__Host-slip-'))).toHaveLength(2);
  observe(
    'Two HTML challenges per link. Raw denied before unlock, 403 then 200 then 429. Two secure HTTP-only grants and both raw sources matched.',
  );
});
