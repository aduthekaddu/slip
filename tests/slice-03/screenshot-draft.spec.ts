import { test, expect } from '@playwright/test';
import { noteBox, openComposer, waitForSaved, publishButton } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { alt, pick } from '../support/screens.ts';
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
  await publishButton(page).click();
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
