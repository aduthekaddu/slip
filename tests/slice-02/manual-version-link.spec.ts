import { expect, test } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { twoVersions } from '../support/shares.ts';

test('manually copy an older link-only version from owner history', async ({ browser, context }) => {
  expectation('Clipboard denial selects the shareable version 1 URL. A signed-out reader opens that selection while latest shows version 2.');
  const { page } = await signIn(context, 'manual-pin');
  const { first, latest, url } = await twoVersions(page);
  await page.getByText('Account', { exact: true }).click();
  await page.getByRole('link', { name: 'My shares', exact: true }).click();
  await page.getByRole('link', { name: 'History' }).click();
  await page.getByRole('link', { name: /^Version 1 / }).click();
  await expect(page.locator('#reader-note')).toHaveText(first);
  expect((await page.content()).includes(new URL(url).pathname.slice(3))).toBe(false);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error('clipboard denied'); };
  });
  const pin = page.getByRole('button', { name: 'Copy version link' });
  await pin.click();
  await expect(page.locator('#announce')).toContainText('Couldn’t copy');
  const manual = page.getByRole('textbox', { name: 'Version link to copy' });
  observe('Clipboard denied on version 1. Manual link visible: ' + await manual.isVisible());
  await expect(manual, 'show the recovered version URL for manual copying').toBeVisible();
  await expect(manual).toBeFocused();
  const selected = await manual.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd));
  expect(selected === url + '/v/1').toBe(true);
  expect(selected === await manual.inputValue()).toBe(true);
  const guest = await browser.newPage();
  await guest.goto(selected);
  await expect(guest.locator('.metadata')).toContainText('Version 1');
  await expect(guest.locator('#reader-note')).toHaveText(first);
  await guest.goto(url);
  await expect(guest.locator('.metadata')).toContainText('Version 2');
  await expect(guest.locator('#reader-note')).toHaveText(latest);
  observe('Full selection matched the issued token pin. Guest saw version 1 there and version 2 at latest.');
  await guest.close();
  await page.getByRole('button', { name: 'Copy text' }).click();
  await expect(page.getByRole('textbox', { name: 'Source to copy' })).toHaveValue(first);
});
