import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import {
  alertLine,
  holdDraftStore,
  noteBox,
  openComposer,
  openLinkSettings,
  openSignIn,
  publishAndWait,
  publishButton,
  releaseDraftStore,
  waitForSaved,
} from '../support/composer.ts';
import { accountId, sharesOf } from '../support/db.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { expectation, observe } from '../support/report.ts';
import { authenticate, markdown, post, secret, track } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

test('format survives interrupted save, sign-in, edits and cross-tab adoption', async ({ page, context }) => {
  expectation('Markdown survives a blocked write and email callback. Another tab adopts a format-only change.');
  await openComposer(page);
  await noteBox(page).fill(secret());
  await openLinkSettings(page);
  await expect(markdown(page)).toBeVisible();
  await waitForSaved(page);
  const second = await context.newPage();
  await second.goto('/unused');
  await holdDraftStore(second);
  await markdown(page).press('Space');
  await page.close();
  await releaseDraftStore(second);
  await openComposer(second);
  await expect(second.locator('#settings-toggle')).toContainText('Markdown');
  await openSignIn(second);
  await authenticate(second, uniqueEmail('format'));
  await expect(second.locator('#settings-toggle')).toContainText('Markdown');
  const { body } = await publishAndWait(second);
  if (!('url' in body && body.url)) throw Error('Publish failed');
  track(body.url);
  const path = '/share/' + body.slug + '/edit';
  await openComposer(second, path);
  await openLinkSettings(second);
  await expect(markdown(second)).toBeChecked();
  const third = await context.newPage();
  await openComposer(third, path);
  await openLinkSettings(third);
  const legacy = { kind: 'edit', shareId: body.shareId, base: 1, source: secret(), requestId: randomUUID() };
  expect((await post(second, legacy, 'publish', 409)).code).toBe('refresh_required');
  await markdown(second).uncheck();
  await expect(markdown(third)).not.toBeChecked();
  await third.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw Error('storage unavailable');
    };
  });
  await markdown(third).check();
  await expect(third.locator('#status')).toContainText('Couldn’t save');
  observe('Markdown restored across blocked storage and sign-in, adopted plain, failed save visible');
});

for (const kind of ['create', 'edit'])
  test('retain ' + kind + ' request through format change and new session', async ({ context, browser }) => {
    expectation('Retry only the same account and snapshot, preserve newer format, reject changed reuse.');
    const { page, email } = await signIn(context, 'recover');
    const owner = await accountId(email);
    if (kind === 'edit') {
      const { slug } = await post(page, {
        kind: 'create',
        requestId: randomUUID(),
        source: secret(),
        slug: '',
        visibility: 'link',
      });
      await openComposer(page, '/share/' + slug + '/edit');
    }
    await noteBox(page).fill(secret());
    await openLinkSettings(page);
    await expect(markdown(page)).toBeVisible();
    await markdown(page).check();
    const requests: any[] = [];
    let url = '';
    page.on('request', (r) => {
      if (r.url().endsWith('/api/publish')) requests.push(r.postDataJSON());
    });
    await page.route(
      '**/api/publish',
      async (route) => {
        const result = await route.fetch();
        expect(result.status()).toBe(200);
        url = (await result.json()).url;
        track(url);
        await route.abort();
      },
      { times: 1 },
    );
    await publishButton(page).click();
    await expect(alertLine(page)).toContainText('confirm publication');
    expect(requests[0].expectedAccount).toBe(owner);
    await markdown(page).uncheck();
    await waitForSaved(page);
    await page.reload();
    await waitForSaved(page);
    const other = await browser.newContext();
    const stranger = await signIn(other, 'different');
    expect((await post(stranger.page, requests[0], 'publish', 409)).code).toBe('account_changed');
    expect(await sharesOf(stranger.email)).toHaveLength(0);
    await other.close();
    await context.clearCookies();
    expect((await publishAndWait(page)).status).toBe(401);
    await authenticate(page, email, 1);
    expect(requests.length).toBe(2);
    const { body } = await publishAndWait(page);
    expect('url' in body && body.url === url && body.replayed).toBe(true);
    expect(requests.every((r) => JSON.stringify(r) === JSON.stringify(requests[0]))).toBe(true);
    await page.getByRole('link', { name: 'Continue draft' }).click();
    await openLinkSettings(page);
    await expect(markdown(page)).not.toBeChecked();
    expect((await post(page, { ...requests[0], format: 'plain' }, 'publish', 409)).code).toBe('request_reused');
    expect((await sharesOf(email))[0]?.versions).toBe(kind === 'edit' ? 2 : 1);
    observe('Account switch 409, session loss 401, identical retry 200, format reuse 409');
  });

test('publish request validation', async ({ page, context }) => {
  expectation('Refuse unauthenticated, foreign and non-JSON commands and unknown formats.');
  const data = {
    kind: 'create',
    requestId: randomUUID(),
    source: secret(),
    slug: '',
    visibility: 'link',
    format: 'unknown',
  };
  await post(page, data, 'publish', 401);
  const { email } = await signIn(context, 'validation');
  expect(
    (await page.request.post('/api/publish', { headers: { origin: 'https://example.test' }, data })).status(),
  ).toBe(403);
  expect((await page.request.post('/api/publish', { data: 'plain' })).status()).toBe(415);
  expect((await post(page, data, 'publish', 422)).fields.format).toBeTruthy();
  expect(await sharesOf(email)).toHaveLength(0);
  observe('401, 403, 415, 422 with zero writes');
});
