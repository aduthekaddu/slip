import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { openLinkSettings, openSignIn } from '../support/composer.ts';
import { withDatabase } from '../support/db.ts';
import { signInLink, uniqueEmail } from '../support/inbox.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

// The starter editor keeps its draft as plain text under this localStorage key.
const starterDraftKey = 'slip:new-draft';
const linkPath = /^\/l\/[A-Za-z0-9_-]{22,}$/;
// A fixed prefix lets a reviewer grep a report or log for leaked note text.
const markerPrefix = 'slipmark-';

function noteLine(label: string): string {
  const marker = `${markerPrefix}${randomBytes(12).toString('base64url')}`;
  recordSensitive('note', marker);
  const line = `${label} ${marker}`;
  recordSensitive('note', line);
  return line;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

test('publish-link-only', async ({ page, browser, baseURL }) => {
  expectation(
    'After email sign-in, the owner publishes the refreshed two-line draft and receives a /l/ link. ' +
      'A fresh signed-out browser reads both lines from the first HTML response. ' +
      'Postgres holds one Share for the owner, pointing to version 1.',
  );

  const firstLine = noteLine('Deploy checklist');
  const secondLine = noteLine('Rollback plan');
  const editedLine = noteLine('Rollback owner');
  const seeded = `${firstLine}\n${secondLine}`;
  const edited = `${firstLine}\n${editedLine}`;
  recordSensitive('note', seeded);
  recordSensitive('note', edited);

  // Seed from a same-origin page that is not the editor, so the editor reads the draft on its first load.
  await page.goto('/slip-test-seed');
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [starterDraftKey, seeded]);
  await page.goto('/');

  const note = page.getByRole('textbox', { name: 'Your note', exact: true });
  await expect(note, 'the signed-out editor shows the seeded draft').toHaveValue(seeded);
  observe('Signed-out editor showed the seeded two-line draft: true');

  await note.fill(edited);
  const saved = page.getByRole('status').filter({ hasText: /saved on this device/i });
  await expect(saved, 'the editor reports the edit as saved on this device').toBeVisible();
  observe('Draft status reported the edit as saved on this device: true');
  await page.reload();
  await expect(note, 'the edited draft survives refresh').toHaveValue(edited);
  observe('Edited two-line draft survived refresh: true');

  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish, 'the editor offers a Publish button').toBeVisible();
  observe('Publish button present: true');

  await openLinkSettings(page);
  const access = page.getByRole('group', { name: 'Who can open it', exact: true });
  await expect(access.getByRole('radio', { name: 'Link-only', exact: true }), 'The starter draft keeps Link-only').toBeChecked();
  observe('The imported draft kept Link-only through reload.');
  const accessBox = await access.boundingBox();
  const publishBox = await publish.boundingBox();
  const accessAbove = accessBox !== null && publishBox !== null && accessBox.y < publishBox.y;
  observe(`Who can open it sits above Publish: ${accessAbove}`);
  expect(accessAbove, 'Who can open it sits above Publish').toBe(true);

  await openSignIn(page);
  const email = uniqueEmail('publish-link-only');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
  await expect(page.getByText('Check your inbox').first(), 'the editor confirms the email was sent').toBeVisible();
  observe('Editor showed "Check your inbox": true');

  const signIn = await signInLink(email);
  observe('Sign-in email reached the test inbox: true');

  // Same browser context, so the same browser session and the same saved draft.
  const owner = await page.context().newPage();
  owner.on('request', (request) => {
    const code = new URL(request.url()).searchParams.get('code');
    if (code) recordSensitive('sign-in link', code);
  });
  await owner.goto(signIn);
  for (const cookie of await owner.context().cookies()) recordSensitive('cookie', cookie.value);

  const ownerNote = owner.getByRole('textbox', { name: 'Your note', exact: true });
  await expect(ownerNote, 'the edited draft survives email sign-in').toHaveValue(edited);
  observe('Edited draft survived email sign-in: true');
  await owner.getByRole('button', { name: 'Publish', exact: true }).click();

  const open = owner.getByRole('link', { name: 'Open', exact: true });
  await expect(open, 'the published note offers an Open link').toBeVisible();
  const href = (await open.getAttribute('href')) ?? '';
  const shareUrl = new URL(href, owner.url());
  recordSensitive('share link', shareUrl.href);
  if (shareUrl.pathname.startsWith('/l/')) recordSensitive('share link', shareUrl.pathname.slice('/l/'.length));
  const isLinkPath = linkPath.test(shareUrl.pathname);
  observe(`Open link path matches /l/<token of 22 or more URL-safe characters>: ${isLinkPath}`);
  expect(isLinkPath, 'the Open link points to /l/<token>').toBe(true);
  const sameOrigin = shareUrl.origin === new URL(baseURL ?? '').origin;
  observe(`Open link uses the app origin: ${sameOrigin}`);
  expect(sameOrigin, 'the Open link uses the app origin').toBe(true);

  // Read the system clipboard, then use that exact value in a new session.
  await owner.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = owner.getByRole('button', { name: 'Copy share link', exact: true });
  await copy.click();
  await expect(owner.locator('#announce')).toHaveText('Copied to the clipboard.');
  const copied = await owner.evaluate(() => navigator.clipboard.readText());
  expect(copied === shareUrl.href, 'Copy share link put the exact Open URL on the clipboard').toBe(true);
  observe('Copy share link put the exact issued URL on the clipboard: true');

  // A click grants transient clipboard access in Chromium even with no
  // permissions pre-granted. Explicitly deny writes for this context.
  await owner.evaluate(() => navigator.clipboard.writeText('manual copy test'));
  const cdp = await owner.context().newCDPSession(owner);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  await cdp.send('Browser.setPermission', {
    browserContextId: targetInfo.browserContextId,
    permission: { name: 'clipboard-write' },
    origin: shareUrl.origin,
    setting: 'denied',
  });
  await copy.click();
  const manual = owner.getByRole('textbox', { name: 'Your link', exact: true });
  await expect(manual, 'copy denial leaves the link visible').toBeVisible();
  await expect(manual, 'the link is focused for manual copy').toBeFocused();
  const selected = await manual.evaluate((input: HTMLInputElement) =>
    input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0),
  );
  expect(selected === copied, 'manual copy selects the entire issued URL').toBe(true);
  await expect(owner.getByText(/copy the selected link/i)).toBeVisible();
  await owner.keyboard.press('ControlOrMeta+c');
  await cdp.detach();
  await owner.context().grantPermissions(['clipboard-read']);
  const pasted = await owner.evaluate(() => navigator.clipboard.readText());
  expect(pasted === copied, 'the manual copy put the same full URL on the clipboard').toBe(true);
  observe('Clipboard denied: selected the full URL and copied it manually');

  const reader = await browser.newContext();
  try {
    const response = await reader.request.get(shareUrl.href);
    observe(`Signed-out GET of the link returned ${response.status()}`);
    expect(response.status(), 'a signed-out browser can open the link').toBe(200);
    const html = await response.text();
    const hasBoth = html.includes(escapeHtml(firstLine)) && html.includes(escapeHtml(editedLine));
    observe(`First HTML response contains both lines: ${hasBoth}`);
    expect(hasBoth, 'the first HTML response contains both lines').toBe(true);

    const readerPage = await reader.newPage();
    await readerPage.goto(copied);
    const keepsLines = (await readerPage.locator('main').innerText()).includes(edited);
    observe(`Reader <main> text holds both lines separated by a line break: ${keepsLines}`);
    expect(keepsLines, 'the reader preserves both lines').toBe(true);
  } finally {
    await reader.close();
  }

  const shares = await withDatabase(
    (sql) => sql<{ current_version: number; visibility: string; versions: number }[]>`
      select s.current_version, s.visibility,
        (select count(*)::int from slip.versions v where v.share_id = s.id) as versions
      from slip.shares s
      join auth.users u on u.id = s.owner_id
      where u.email = ${email}
    `,
  );
  observe(`Shares owned by the test account: ${shares.length}`);
  expect(shares.length, 'Postgres holds one Share for the owner').toBe(1);
  const [share] = shares;
  observe(`Share current_version: ${share.current_version}, visibility: ${share.visibility}`);
  observe(`Versions stored for the Share: ${share.versions}`);
  expect(share.current_version, 'the Share points to version 1').toBe(1);
  expect(share.visibility, 'the Share is link-only').toBe('link');
  expect(share.versions, 'the Share has exactly one version').toBe(1);
});
