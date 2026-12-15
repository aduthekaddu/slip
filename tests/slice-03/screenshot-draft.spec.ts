import { test, expect } from '@playwright/test';
import { copyTextButton, holdDraftStore, releaseDraftStore, noteBox, openComposer, openSignIn, waitForSaved, publishButton } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { alt, pick, publishImage } from '../support/screens.ts';
import { authenticate, secret } from '../support/shares.ts';
import { uniqueEmail } from '../support/inbox.ts';
test('paste at selection, recover files and edit alt across reload and sign-in', async ({ context, page }) => {
  expectation(
    'Clipboard and picker keep the selection, marker, preview and editable alt through reload, other tabs and email verification.',
  );
  await context.grantPermissions(['clipboard-write', 'clipboard-read']);
  await openComposer(page);
  const box = noteBox(page);
  await box.fill('a--b');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    document.querySelector('textarea')!.setSelectionRange(1, 3);
  });
  await box.press('Control+v');
  await expect(alt(page)).toBeVisible({ timeout: 3000 });
  const label = secret();
  await alt(page).fill(label);
  const expected = 'a![' + label + '](slip:1)b';
  expect((await box.inputValue()) === expected).toBe(true);
  await waitForSaved(page);
  const tab = await context.newPage();
  await openComposer(tab);
  expect((await alt(tab).inputValue()) === label).toBe(true);
  await tab.close();
  await openComposer(page);
  await openSignIn(page);
  await authenticate(page, uniqueEmail('draft'));
  await expect(alt(page)).toBeVisible();
  expect((await box.inputValue()) === expected).toBe(true);
  await box.press('End');
  await box.evaluate((node) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'mixed');
    data.items.add(new File([new Uint8Array([1])], 'mixed.png', { type: 'image/png' }));
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(alt(page)).toHaveCount(2);
  expect((await box.inputValue()).split('mixed').length).toBe(2);
  await page.getByRole('button', { name: 'Remove', exact: true }).last().click();
  await pick(page);
  await expect(alt(page)).toHaveCount(2);
  await page.getByLabel('Add screenshot').setInputFiles([]);
  await expect(alt(page)).toHaveCount(2);
  observe(
    'System paste, mixed clipboard event, picker, cancel, removal and reload across two tabs and email sign-in matched.',
  );
});

test('failed file save keeps immediate text and a recoverable missing reference', async ({ page }) => {
  expectation(
    'When a local file write fails, preserve typed text, explain the missing screenshot and block a partial publish.',
  );
  await openComposer(page);
  const prose = secret();
  await noteBox(page).fill(prose);
  await waitForSaved(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (String(value.key).startsWith('file:')) throw Error('File quota reached');
      return put.call(this, value, key);
    };
  });
  await pick(page);
  await expect(page.locator('#status')).toContainText('Couldn’t save');
  await noteBox(page).press('End');
  await noteBox(page).press('x');
  const source = await noteBox(page).inputValue();
  await openComposer(page);
  expect((await noteBox(page).inputValue()) === source).toBe(true);
  await expect(page.getByLabel('Reselect screenshot')).toBeAttached();
  await publishButton(page).click();
  await expect(page.locator('#alert')).toContainText('screenshot');
  await expect(page.locator('#signin-panel')).toBeHidden();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  expect((await noteBox(page).inputValue()) === prose + 'x').toBe(true);
  observe(
    'File quota failure reported, immediate text recovered, missing file visible, partial publish refused and editable after removal.',
  );
});

for (const stored of [false, true]) {
  test('paste during recovery ' + (stored ? 'with a saved screenshot' : 'without a draft'), async ({ context, page }) => {
    expectation('Keep early typing, selection and each pasted file through recovery, reload and Publish.');
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);
    await openComposer(page);
    const prefix = stored ? secret() : '';
    if (stored) {
      await noteBox(page).fill(prefix);
      await pick(page);
      await waitForSaved(page);
    }
    const early = secret();
    const editor = await context.newPage();
    const box = noteBox(editor);
    await holdDraftStore(page);
    try {
      await editor.goto('/');
      await expect(box).toBeFocused();
      await editor.keyboard.type(early);
      await editor.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 60;
        const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      });
      await box.press('Control+v');
      await expect(editor.locator('#attachments img')).toHaveJSProperty('naturalWidth', 60);
      await editor.keyboard.type('!');
      await editor.keyboard.press('Shift+ArrowLeft');
      await editor.keyboard.press('Shift+Tab');
      await expect(copyTextButton(editor)).toBeFocused();
      await expect(publishButton(editor)).toBeDisabled();
    } finally {
      await releaseDraftStore(page);
    }
    await waitForSaved(editor);
    await expect(copyTextButton(editor)).toBeFocused();
    const widths = stored ? [40, 60] : [60];
    await expect(alt(editor)).toHaveCount(widths.length);
    const source = secret(await box.inputValue());
    expect(await box.evaluate((e: HTMLTextAreaElement) => e.value.slice(e.selectionStart, e.selectionEnd) === '!')).toBe(true);
    await openComposer(editor);
    expect((await box.inputValue()) === source).toBe(true);
    await expect(alt(editor)).toHaveCount(widths.length);
    await openSignIn(editor);
    await authenticate(editor, uniqueEmail('startup'));
    const share = await publishImage(editor);
    await editor.goto(share.url + '?read');
    const reader = editor.locator('#reader-note');
    expect((await reader.textContent())?.trim() === prefix + early + '!').toBe(true);
    const images = reader.locator('img');
    await expect(images).toHaveCount(widths.length);
    for (const [i, width] of widths.entries()) await expect(images.nth(i)).toHaveJSProperty('naturalWidth', width);
    observe('Early paste survived reload and sign-in. Reader text and image widths matched in source order.');
  });
}
