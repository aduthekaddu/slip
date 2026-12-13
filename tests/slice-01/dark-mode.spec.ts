import { expect, test } from '@playwright/test';
import { noteBox, openComposer } from '../support/composer.ts';
import { isTransparent, luminance, style } from '../support/colors.ts';
import { expectation, observe } from '../support/report.ts';

test('dark mode follows the device and can be switched', async ({ browser }) => {
  expectation(
    'With a dark device setting the editor is dark with light text. The theme button switches to light, the ' +
      'choice survives a refresh, and a light device can switch to dark the same way.',
  );
  const dark = await browser.newContext({ colorScheme: 'dark' });
  const light = await browser.newContext({ colorScheme: 'light' });
  try {
    const page = await dark.newPage();
    await openComposer(page);
    const body = page.locator('body');
    const darkFill = await style(body, 'background-color');
    expect(isTransparent(darkFill), 'the page paints its own background').toBe(false);
    const darkBackground = luminance(darkFill);
    const darkText = luminance(await style(noteBox(page), 'color'));
    observe(`Dark device: background ${darkBackground.toFixed(2)}, text ${darkText.toFixed(2)}`);
    expect(darkBackground, 'a dark device gets a dark page').toBeLessThan(0.05);
    expect(darkText, 'the note text is light on a dark page').toBeGreaterThan(0.6);

    await page.getByRole('button', { name: 'Use light theme', exact: true }).click();
    await expect.poll(async () => luminance(await style(body, 'background-color'))).toBeGreaterThan(0.85);
    await page.reload();
    await expect.poll(async () => luminance(await style(body, 'background-color'))).toBeGreaterThan(0.85);
    observe('The light choice survived a refresh on a dark device: true');

    const day = await light.newPage();
    await openComposer(day);
    expect(luminance(await style(day.locator('body'), 'background-color')), 'a light device gets a light page')
      .toBeGreaterThan(0.85);
    await day.getByRole('button', { name: 'Use dark theme', exact: true }).click();
    await expect.poll(async () => luminance(await style(day.locator('body'), 'background-color'))).toBeLessThan(0.05);
    observe('A light device switched to dark: true');
  } finally {
    await dark.close();
    await light.close();
  }
});
