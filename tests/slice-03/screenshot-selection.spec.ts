import { test, expect } from '@playwright/test';
import { noteBox, openComposer, publishButton, waitForSaved } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { alt, attach, fixture, pick, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { secret, track } from '../support/shares.ts';

test('publish screenshots in source order and start a blank note', async ({ context }) => {
  expectation('A screenshot inserted before the first appears first in the reader. New note clears the published draft.');
  const { page } = await signIn(context, 'order');
  const box = noteBox(page);
  await box.fill(secret());
  await pick(page);
  await box.press('Control+Home');
  await pick(page, fixture('red', 60));
  await waitForSaved(page);
  const share = await publishImage(page);
  const reader = await context.newPage();
  await reader.goto(share.url + '?read');
  const images = reader.locator('#reader-note img');
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveAttribute('width', '60');
  await expect(images.last()).toHaveAttribute('width', '40');
  await page.getByRole('link', { name: 'New note' }).click();
  await expect(page.locator('#status')).not.toHaveAttribute('data-tone', 'busy');
  expect((await box.inputValue()) === '').toBe(true);
  await expect(alt(page)).toHaveCount(0);
  observe('The reader showed both screenshots in source order. New note had no text or attachments.');
});

for (const method of ['picker', 'paste']) {
  test('replace a selected screenshot by ' + method, async ({ context }) => {
    expectation('Only the replacement survives reload and publishes between the original text fragments.');
    const { page } = await signIn(context, method);
    const box = noteBox(page);
    await box.fill('ab');
    await box.press('ArrowLeft');
    await pick(page);
    await waitForSaved(page);
    await box.focus();
    await box.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(1, node.value.length - 1));
    if (method === 'picker') await pick(page, fixture('red', 60));
    else {
      await context.grantPermissions(['clipboard-write', 'clipboard-read']);
      await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 60;
        const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      });
      await box.press('Control+v');
    }
    await expect(page.locator('#attachments img').last()).toHaveJSProperty('naturalWidth', 60);
    await waitForSaved(page);
    const source = secret(await box.inputValue());
    expect(/^a!\[\]\(slip:\d+\)b$/.test(source)).toBe(true);
    await openComposer(page);
    expect((await box.inputValue()) === source).toBe(true);
    await publishButton(page).click();
    await expect(page.locator('#issued:visible, #alert:not(:empty)')).toBeVisible();
    await expect(alt(page)).toHaveCount(1);
    await expect(page.locator('#issued')).toBeVisible();
    const url = await page.locator('#issued-url').inputValue();
    track(url);
    await page.goto(url + '?read');
    const note = page.locator('#reader-note');
    await expect(note).toHaveText('ab');
    await expect(note.locator('img')).toHaveCount(1);
    await expect(note.locator('img')).toHaveAttribute('width', '60');
    observe('Reload preserved the edited note. Publish kept one replacement screenshot and both text fragments.');
  });
}

for (const action of ['move', 'undo', 'move across reload', 'delete']) {
  test('screenshot marker: ' + action, async ({ context }) => {
    expectation('The saved note publishes only the screenshots still present, with their original bytes and placement.');
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);
    const { page } = await signIn(context, 'marker');
    const box = noteBox(page);
    const prose = secret();
    const { source, label, bytes } = await attach(page, 'teal', prose);
    const marker = source.slice(prose.length);
    await box.press('Control+End');
    await box.evaluate((node: HTMLTextAreaElement, start) => node.setSelectionRange(start, node.value.length), prose.length);
    await box.press(action.startsWith('move') ? 'Control+x' : 'Backspace');
    await waitForSaved(page);
    expect((await box.inputValue()) === prose).toBe(true);
    await expect(alt(page)).toHaveCount(0);
    let expected = prose;
    if (action === 'undo') {
      await box.press('Control+z');
      expected = source;
    } else if (action.startsWith('move')) {
      if (action === 'move across reload') {
        await openComposer(page);
        await box.press('Control+End');
        await pick(page, fixture('red', 60));
        await waitForSaved(page);
        expected = secret(await box.inputValue());
      }
      await box.press('Control+Home');
      await box.press('Control+v');
      expected = secret(marker + expected);
    }
    await waitForSaved(page);
    await openComposer(page);
    expect((await box.inputValue()) === expected).toBe(true);
    const count = action === 'delete' ? 0 : action === 'move across reload' ? 2 : 1;
    expect.soft(await alt(page).count(), 'Recovered screenshots').toBe(count);
    const share = await publishImage(page);
    await page.goto(share.url + '?read');
    const note = page.locator('#reader-note');
    expect((await note.textContent())?.trim() === prose, 'Reader contains no literal marker').toBe(true);
    const images = note.locator('img');
    await expect(images).toHaveCount(count);
    if (count) {
      const original = images.first();
      expect((await original.getAttribute('alt')) === label).toBe(true);
      expect(await original.evaluate((img) => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('#reader-note')!);
        range.setEndBefore(img);
        return range.toString().trim().length;
      })).toBe(action === 'undo' ? prose.length : 0);
      const response = await page.request.get(await original.evaluate((img: HTMLImageElement) => img.src));
      expect((await response.body()).equals(bytes)).toBe(true);
      if (count === 2) await expect(images.last()).toHaveAttribute('width', '60');
    }
    observe('Recovered attachment count, reader text, image order and original file bytes matched the edit.');
  });
}
