import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { noteBox, openComposer, publishButton, waitForSaved } from '../support/composer.ts';
import { signInLink, uniqueEmail } from '../support/inbox.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

test('sign-in link opened in another browser says where the draft is', async ({ browser }) => {
  expectation(
    'Opening the sign-in email in a different browser shows a notice above the editor. It says the draft is ' +
      'safe in the browser that asked for the link and offers a new link from here. A refresh does not repeat ' +
      'it, and the first browser still has the draft.',
  );
  const asking = await browser.newContext();
  const elsewhere = await browser.newContext();
  try {
    const page = await asking.newPage();
    await openComposer(page);
    const text = `Packing list slipmark-${randomBytes(9).toString('base64url')}`;
    recordSensitive('note', text);
    await noteBox(page).fill(text);
    await waitForSaved(page);
    await publishButton(page).click();
    const email = uniqueEmail('sign-in-elsewhere');
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
    await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
    await expect(page.getByText('Check your inbox').first(), 'the editor confirms the email was sent').toBeVisible();
    const link = await signInLink(email);

    const other = await elsewhere.newPage();
    other.on('request', (request) => {
      const code = new URL(request.url()).searchParams.get('code');
      if (code) recordSensitive('sign-in link', code);
    });
    await other.goto(link);
    await expect(other.locator('#ticket'), 'the other browser stays signed out').toHaveAttribute(
      'data-signed-in',
      'false',
    );
    const notice = other.getByRole('alert').filter({ hasText: /browser where you asked/i });
    await expect(notice, 'the notice names the browser that asked for the link').toBeVisible();
    await expect(notice, 'the notice says the draft is safe').toContainText(/draft is safe/i);
    const noticeBox = await notice.boundingBox();
    const editorBox = await noteBox(other).boundingBox();
    const above = noticeBox !== null && editorBox !== null && noticeBox.y + noticeBox.height <= editorBox.y + 1;
    observe(`The notice sits above the editor: ${above}`);
    expect(above, 'the notice sits above the editor').toBe(true);
    await expect
      .poll(() => new URL(other.url()).searchParams.has('signin'), { message: 'a refresh will not repeat the notice' })
      .toBe(false);

    await other.getByRole('button', { name: 'Send a new link here', exact: true }).click();
    await expect(other.getByRole('textbox', { name: 'Email', exact: true }), 'a new link can be sent here').toBeFocused();
    observe('The notice offered a new link from the second browser: true');

    await page.reload();
    await expect(noteBox(page), 'the first browser still has the draft').toHaveValue(text);
    observe('The first browser kept the draft: true');
  } finally {
    await asking.close();
    await elsewhere.close();
  }
});
