import { expect, test } from '@playwright/test';
import { noteBox, openComposer, openSignIn, publishButton } from '../support/composer.ts';
import { isTransparent, style } from '../support/colors.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { expectation, observe } from '../support/report.ts';
import { signIn } from '../support/session.ts';

test('buttons look like buttons and the account menu closes with Escape', async ({ browser }) => {
  expectation(
    'Publish is a filled button. Use a different email reads as a link-style button. The Account menu ' +
      'closes on Escape and returns focus to Account.',
  );
  const visitor = await browser.newContext();
  const member = await browser.newContext();
  try {
    const page = await visitor.newPage();
    await openComposer(page);
    const fill = await style(publishButton(page), 'background-color');
    observe(`Publish has a filled background: ${!isTransparent(fill)}`);
    expect(isTransparent(fill), 'Publish has a filled background').toBe(false);

    await noteBox(page).fill('Checking the buttons.');
    await openSignIn(page);
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(uniqueEmail('controls'));
    await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
    const change = page.getByRole('button', { name: 'Use a different email', exact: true });
    await expect(change).toBeVisible();
    const underline = await style(change, 'text-decoration-line');
    observe(`Use a different email is underlined: ${underline.includes('underline')}`);
    expect(underline, 'Use a different email is underlined').toContain('underline');

    const { page: signedIn } = await signIn(member, 'controls-account');
    const account = signedIn.locator('details.account');
    await signedIn.getByText('Account', { exact: true }).click();
    await expect(account).toHaveAttribute('open', '');
    await signedIn.keyboard.press('Escape');
    await expect(account, 'Escape closes the Account menu').not.toHaveAttribute('open', '');
    await expect(signedIn.locator('details.account > summary'), 'focus returns to Account').toBeFocused();
    observe('Escape closed the Account menu and focused Account: true');
  } finally {
    await visitor.close();
    await member.close();
  }
});
