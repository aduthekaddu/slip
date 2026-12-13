import { test, expect } from '@playwright/test';
import { noteBox, openComposer, publishButton, waitForSaved } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { alt, attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { post, secret } from '../support/shares.ts';
import { randomUUID } from 'node:crypto';
test('retry a lost commit before restaging and preserve later changes', async ({ context }) => {
  expectation(
    'Retry the same screenshot request after create and edit. Changed requests conflict and typing while pending survives.',
  );
  const { page } = await signIn(context, 'receipt');
  let path = '/';
  for (const version of [1, 2]) {
    await openComposer(page, path);
    if (version === 1) await attach(page);
    else await alt(page).fill(secret());
    const held = Promise.withResolvers<void>();
    const received = Promise.withResolvers<Record<string, any>>();
    await page.route(
      '**/api/publish',
      async (route) => {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(200);
        received.resolve(route.request().postDataJSON());
        await held.promise;
        await route.abort();
      },
      { times: 1 },
    );
    await publishButton(page).click();
    const intent = await received.promise;
    const next = secret();
    await alt(page).fill(next);
    // End alone stops inside a wrapped marker. Insert after the entire reference.
    await noteBox(page).press('Control+End');
    await noteBox(page).press('x');
    await waitForSaved(page);
    const changedSource = await noteBox(page).inputValue();
    expect(changedSource.endsWith(')x')).toBe(true);
    observe(
      'Version ' + version + ' matches intended alt after typing: ' + ((await alt(page).inputValue()) === next),
    );
    held.resolve();
    await expect(page.locator('#alert')).not.toBeEmpty();
    await openComposer(page, path);
    observe(
      'Version ' + version + ' matches intended alt on reload: ' + ((await alt(page).inputValue()) === next),
    );
    let uploads = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/uploads')) uploads++;
    });
    const share = await publishImage(page);
    expect(share.replayed && share.version === version && uploads === 0).toBe(true);
    const img = intent.images[0];
    const changed = img.imageId ? { ...img, imageId: randomUUID() } : { ...img, fileId: randomUUID() };
    expect((await post(page, { ...intent, images: [changed] }, 'publish', 409)).code).toBe('request_reused');
    await page.getByText('Continue draft', { exact: true }).click();
    await expect(alt(page)).toBeVisible();
    expect((await alt(page).inputValue()) === next).toBe(true);
    expect((await noteBox(page).inputValue()) === changedSource).toBe(true);
    path = '/share/' + share.slug + '/edit';
  }
  observe(
    'Create and edit returned their receipts before upload. Changed identity conflicted. Continue draft kept later alt and text.',
  );
});
