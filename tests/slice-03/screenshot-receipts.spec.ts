import { test, expect } from '@playwright/test';
import {
  failureCode,
  publishAndWait,
  noteBox,
  openComposer,
  publishButton,
  waitForSaved,
} from '../support/composer.ts';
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
    else {
      await page.getByRole('checkbox', { name: 'Autosave' }).uncheck();
      await alt(page).fill(secret());
    }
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

for (const restore of ['while publishing', 'after reload', 'then remove'] as const)
  test('cut a published screenshot and paste it back ' + restore, async ({ context }) => {
    expectation('The confirmed pin stays text-only. Later edits keep the pasted screenshot unless removed.');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { page } = await signIn(context, 'cut');
    const before = secret();
    const photo = await attach(page, 'teal', before);
    const { url, slug } = await publishImage(page);
    const edit = '/share/' + slug + '/edit';
    await openComposer(page, edit);
    await page.getByRole('checkbox', { name: 'Autosave' }).uncheck();
    const note = noteBox(page);
    await note.selectText();
    await note.evaluate(
      (field: HTMLTextAreaElement, start) => field.setSelectionRange(start, field.value.length),
      before.length,
    );
    await note.press('Control+x');
    expect((await note.inputValue()) === before).toBe(true);
    await expect(alt(page)).toHaveCount(0);

    const held = Promise.withResolvers<void>();
    const committed = Promise.withResolvers<number>();
    await page.route(
      '**/api/publish',
      async (route) => {
        const response = await route.fetch();
        committed.resolve(response.status());
        await held.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const paste = async () => {
      await note.press('Control+Home');
      await note.press('Control+v');
      await expect(alt(page)).toHaveCount(1);
      expect((await alt(page).inputValue()) === photo.label).toBe(true);
    };
    const after = secret();
    try {
      await publishButton(page).click();
      expect(await committed.promise).toBe(200);
      if (restore !== 'after reload') await paste();
      if (restore === 'then remove') await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await note.press('Control+End');
      await page.keyboard.insertText(after);
      await waitForSaved(page);
    } finally {
      held.resolve();
    }
    await page.getByText('Continue draft', { exact: true }).click();
    await waitForSaved(page);
    await openComposer(page, edit);
    if (restore === 'after reload') await paste();
    const keep = restore !== 'then remove';
    const expected = (keep ? photo.source.slice(before.length) : '') + before + after;
    expect((await note.inputValue()) === expected).toBe(true);
    await expect(alt(page)).toHaveCount(keep ? 1 : 0);
    const reply = await publishAndWait(page);
    expect(
      reply.status,
      'Continued publish returned HTTP ' + reply.status + ' (' + failureCode(reply.body) + ')',
    ).toBe(200);
    await expect(page.locator('#issued')).toBeVisible();
    for (const [version, source] of [
      [2, before],
      [3, expected],
    ] as const) {
      const pin = url + '/v/' + version;
      await page.goto(pin);
      expect((await (await page.request.get(pin + '/raw')).text()) === source).toBe(true);
      const image = page.locator('#reader-note img');
      await expect(image).toHaveCount(version === 3 && keep ? 1 : 0);
      if (version === 3 && keep) {
        expect((await image.getAttribute('alt')) === photo.label).toBe(true);
        const src = await image.getAttribute('src');
        expect(src!.startsWith(new URL(pin).pathname + '/images/')).toBe(true);
        expect((await (await page.request.get(src!)).body()).equals(photo.bytes)).toBe(true);
      }
    }
    observe('Confirmed text-only pin and continued pin matched exact source, placement and expected image count.');
  });
