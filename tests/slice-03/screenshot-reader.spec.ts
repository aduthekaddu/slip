import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { openLinkSettings, noteBox, publishButton } from '../support/composer.ts';
import { markdown } from '../support/shares.ts';
test('narrow picker and a script-free Markdown reader', async ({ browser }) => {
  expectation(
    'At 375 pixels use the file picker, keep keyboard order and only render attached Markdown images with reserved dimensions.',
  );
  const context = await browser.newContext({ viewport: { width: 375, height: 720 }, hasTouch: true });
  const { page } = await signIn(context, 'reader');
  await noteBox(page).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(publishButton(page)).toBeFocused();
  await openLinkSettings(page);
  await markdown(page).check();
  const { label } = await attach(
    page,
    'red',
    '![outside](https://example.test/demo.png)\n\n`![code](slip:1)`\n\n',
  );
  const { url } = await publishImage(page);
  const reader = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 720 } });
  await reader.goto(url);
  const image = reader.locator('#reader-note img');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('width', '40');
  await expect(image).toHaveAttribute('height', '25');
  expect((await image.getAttribute('alt')) === label).toBe(true);
  await expect(reader.locator('code')).toHaveText('![code](slip:1)');
  expect(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  observe(
    'Touch picker, keyboard order and script-free narrow layout passed. Only the uploaded image rendered. Fenced-off text stayed literal.',
  );
});
