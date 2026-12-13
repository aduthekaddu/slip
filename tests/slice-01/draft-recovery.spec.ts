import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  accessRadio,
  chooseAccess,
  copyTextButton,
  enterSlug,
  noteBox,
  openComposer,
  openLinkSettings,
  publishButton,
  slugBox,
  statusLine,
  waitForSaved,
} from '../support/composer.ts';
import { signInLink, uniqueEmail } from '../support/inbox.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

// The starter editor kept its one draft as plain text under this localStorage key.
const starterDraftKey = 'slip:new-draft';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('draft-recovery', async ({ page, browser }) => {
  expectation(
    'A starter-format draft keeps its text, chosen slug, and access setting through a refresh and through ' +
      'email sign-in. In a separate run with a failing IndexedDB write, the editor shows a visible error, ' +
      'keeps the typed text, and Copy text still works.',
  );

  const seeded = `${marked('Release steps')}\n${marked('Who to call')}`;
  recordSensitive('note', seeded);
  const slug = `recovery-${randomBytes(4).toString('hex')}`;

  // Seed from a same-origin page that is not the editor, so the editor reads it on first load.
  await page.goto('/slip-test-seed');
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [starterDraftKey, seeded]);
  await openComposer(page);
  await expect(noteBox(page), 'the editor imports the starter draft').toHaveValue(seeded);
  observe('Editor imported the starter-format draft: true');

  await enterSlug(page, slug);
  await chooseAccess(page, 'public');
  await waitForSaved(page);

  await page.reload();
  await expect(noteBox(page), 'the text survives refresh').toHaveValue(seeded);
  await openLinkSettings(page);
  await expect(slugBox(page), 'the slug survives refresh').toHaveValue(slug);
  await expect(accessRadio(page, 'public'), 'the access setting survives refresh').toBeChecked();
  observe('Text, slug, and access setting survived refresh: true');

  const email = uniqueEmail('draft-recovery');
  await publishButton(page).click();
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
  await expect(page.getByText('Check your inbox').first(), 'the editor confirms the email was sent').toBeVisible();
  page.on('request', (request) => {
    const code = new URL(request.url()).searchParams.get('code');
    if (code) recordSensitive('sign-in link', code);
  });
  await page.goto(await signInLink(email));
  for (const cookie of await page.context().cookies()) recordSensitive('cookie', cookie.value);

  await expect(page.locator('#ticket'), 'the editor shows the account as signed in').toHaveAttribute(
    'data-signed-in',
    'true',
  );
  await expect(noteBox(page), 'the text survives sign-in').toHaveValue(seeded);
  await openLinkSettings(page);
  await expect(slugBox(page), 'the slug survives sign-in').toHaveValue(slug);
  await expect(accessRadio(page, 'public'), 'the access setting survives sign-in').toBeChecked();
  observe('Text, slug, and access setting survived email sign-in: true');

  // A separate run, in a browser whose IndexedDB writes always fail.
  const broken = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    await broken.addInitScript(() => {
      IDBObjectStore.prototype.put = function put(): IDBRequest {
        throw new DOMException('The draft store is unavailable.', 'UnknownError');
      };
    });
    const offline = await broken.newPage();
    await openComposer(offline);
    const typed = marked('Drafted while storage is broken');
    await noteBox(offline).fill(typed);

    await expect(statusLine(offline), 'the editor reports the failed save').toHaveAttribute('data-tone', 'error');
    const message = (await statusLine(offline).innerText()).trim();
    observe(`Failed save showed a visible error of ${message.length} characters: ${message.length > 0}`);
    expect(message.length, 'the failed save shows a message').toBeGreaterThan(0);
    await expect(noteBox(offline), 'the failed save keeps the typed text').toHaveValue(typed);
    observe('Typed text survived the failed save: true');

    await copyTextButton(offline).click();
    await expect(offline.locator('#announce'), 'Copy text still copies').toHaveText('Copied to the clipboard.');
    const copied = await offline.evaluate(() => navigator.clipboard.readText());
    observe(`Copy text put the note on the clipboard: ${copied === typed}`);
    expect(copied === typed, 'Copy text put the note on the clipboard').toBe(true);
  } finally {
    await broken.close();
  }
});
