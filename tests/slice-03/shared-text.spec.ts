import { test, expect } from '@playwright/test';
import { noteBox, openComposer } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { change, secret } from '../support/shares.ts';

test('visitors edit text around an existing screenshot', async ({ page, browser }) => {
  expectation('A public edit preserves the screenshot and format. The visitor cannot remove the screenshot or manage the note.');
  await openComposer(page);
  const { bytes, source, label } = await attach(page);
  const { url, slug } = await publishImage(page);
  await page.goto('/my-shares/' + slug);
  await change(page, 'Allow anyone with this public link to edit');
  const visitor = await browser.newPage();
  try {
    await visitor.goto(url);
    await visitor.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(noteBox(visitor)).toHaveValue(source);
    await expect(visitor.getByRole('button', { name: 'Remove' })).toHaveCount(0);
    const next = secret('Updated ' + source);
    await noteBox(visitor).fill(next);
    await expect(visitor.locator('#status')).toContainText('Live');
    await noteBox(visitor).fill(secret());
    await expect(visitor.locator('#alert')).toContainText('screenshot');
    expect(await (await visitor.request.get(url + '/raw')).text()).toBe(next);
    for (const number of [1, 2]) {
      await visitor.goto(url + '/v/' + number);
      const image = visitor.locator('#reader-note img');
      await expect(image).toHaveAttribute('alt', label);
      const src = await image.getAttribute('src');
      if (!src) throw Error('Missing screenshot');
      expect((await (await visitor.request.get(src)).body()).equals(bytes)).toBe(true);
    }
    observe('Two pinned versions returned identical screenshot bytes and alt text. Removing the marker did not replace the latest version.');
  } finally {
    await visitor.close();
  }
});
