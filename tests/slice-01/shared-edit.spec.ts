import { expect, test } from '@playwright/test';
import { hasReceiptCapacity } from '../../src/lib/server/receipts.ts';
import { noteBox, openComposer, enterSlug, publishAndWait } from '../support/composer.ts';
import { versionCount, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { change, post, secret, track } from '../support/shares.ts';

test('a visitor can change text only while editing is enabled', async ({ browser, context }) => {
  expectation('Public is read-only by default. Opting in permits text edits, preserves pins and keeps rejected drafts local even after editing resumes.');
  const { page } = await signIn(context, 'shared-edit');
  const guest = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  const other = await browser.newPage();
  const slug = 'shared-edit';
  const path = '/share/' + slug;
  const management = '/my-shares/' + slug;
  const first = secret(), next = secret(), late = secret();
  const allow = 'Allow anyone with this public link to edit';
  const edit = guest.getByRole('link', { name: 'Edit', exact: true });
  try {
    await openComposer(page);
    await enterSlug(page, slug);
    await noteBox(page).fill(first);
    const { body } = await publishAndWait(page);
    if (!('url' in body && body.url)) throw Error('No public link');
    track(body.url);
    await guest.goto(path);
    await expect(edit).toHaveCount(0);
    await page.goto(management);
    await expect(page.getByRole('button', { name: allow })).toBeVisible({ timeout: 3000 });
    await change(page, allow);
    await guest.reload();
    await expect(noteBox(guest)).toHaveCount(0);
    await guest.getByRole('button', { name: 'Copy text' }).click();
    await expect.poll(() => guest.evaluate(() => navigator.clipboard.readText())).toBe(first);
    await edit.click();
    await expect(noteBox(guest)).toBeEditable();
    await expect(guest.locator('#settings-toggle')).toBeHidden();
    await other.goto(path);
    await other.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(noteBox(other)).toBeEditable();
    await noteBox(guest).fill(next);
    await expect(guest.locator('#status')).toContainText('Live');
    await noteBox(other).fill(late);
    await expect(other.locator('#alert')).toContainText('Version 2');
    await expect(noteBox(other)).toHaveValue(late);
    expect(await (await other.request.get(path + '/raw')).text()).toBe(next);
    expect((await guest.request.get(management)).status()).toBe(404);
    await other.goto(path + '/v/1');
    await expect(other.locator('#reader-note')).toHaveText(first);
    await expect(other.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
    await change(page, 'Stop shared editing');
    await noteBox(guest).fill(late);
    await expect(guest.locator('#alert')).toContainText('unavailable');
    await expect(noteBox(guest)).toHaveValue(late);
    await change(page, allow);
    let retries = 0;
    guest.on('request', request => {
      if (new URL(request.url()).pathname === '/api/publish') retries++;
    });
    await guest.goto(path);
    await edit.click();
    await expect(noteBox(guest)).toHaveValue(late);
    await expect(noteBox(guest)).toBeEditable();
    await guest.waitForTimeout(1600);
    expect(retries).toBe(0);
    expect(await (await other.request.get(path + '/raw')).text()).toBe(next);
    expect(await versionCount(body.shareId)).toBe(2);
    await change(page, 'Make private');
    expect((await guest.request.get(path)).status()).toBe(404);
    await change(page, 'Make public');
    await guest.goto(path);
    await expect(edit).toHaveCount(0);
    await expect(guest.locator('#reader-note')).toHaveText(next);
    expect(await versionCount(body.shareId)).toBe(2);
    observe('One visitor edit, one conflict. Reopening Edit recovered the rejected draft without a write. Version 1 stayed readable and Private cleared edit access.');
  } finally {
    await guest.close();
    await other.close();
  }
});

test('private notes stay manual before and after a public session', async ({ context, browser }) => {
  expectation('Private keeps its reader and explicit editor. A change to Private blocks an open public editor.');
  const { page } = await signIn(context, 'manual-private');
  const path = '/share/manual-private';
  const first = secret(), second = secret(), late = secret();
  await openComposer(page, path);
  await page.locator('#settings-toggle').click();
  await page.getByRole('radio', { name: 'Private' }).check();
  await noteBox(page).fill(first);
  await page.waitForTimeout(1600);
  expect((await page.request.get(path)).status()).toBe(404);
  const { body } = await publishAndWait(page);
  if (!('url' in body && body.url)) throw Error('No private link');
  track(body.url);
  await page.goto(path);
  await expect(noteBox(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(noteBox(page)).toBeEditable();
  await noteBox(page).fill(second);
  await page.waitForTimeout(1600);
  expect(await versionCount(body.shareId)).toBe(1);
  expect((await publishAndWait(page)).status).toBe(200);
  await page.goto('/my-shares/manual-private');
  await change(page, 'Make public');
  await change(page, 'Allow anyone with this public link to edit');
  const editor = await context.newPage();
  const visitor = await browser.newPage();
  try {
    await openComposer(editor, path);
    await expect(noteBox(editor)).toHaveValue(second);
    await visitor.goto(path);
    await visitor.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(noteBox(visitor)).toBeEditable();
    await change(page, 'Make private');
    for (const tab of [visitor, editor]) {
      await noteBox(tab).fill(late);
      await expect(tab.locator('#alert')).toContainText('unavailable');
      await expect(noteBox(tab)).toHaveValue(late);
    }
    expect((await visitor.request.get(path)).status()).toBe(404);
    expect(await versionCount(body.shareId)).toBe(2);
    observe('Private stayed manual. Both open public editors stopped when the note became private.');
  } finally {
    await visitor.close();
    await editor.close();
  }
});

test('an unchanged save survives a lost reply and a later visitor edit', async ({ context, browser }) => {
  expectation('Two receipts reach a cap of two. Retry returns the original version without charging a write. Changed content and revoked access cannot replay it.');
  const slug = 'unchanged-retry';
  const { page } = await signIn(context, slug);
  const path = '/share/' + slug;
  const first = secret(), next = secret();
  await openComposer(page);
  await enterSlug(page, slug);
  await noteBox(page).fill(first);
  const { body } = await publishAndWait(page);
  if (!('url' in body && body.url)) throw Error('No public link');
  track(body.url);
  await page.goto('/my-shares/' + slug);
  await change(page, 'Allow anyone with this public link to edit');
  const editor = await page.context().newPage();
  const visitor = await browser.newPage();
  try {
    await openComposer(editor, path);
    await editor.getByRole('checkbox', { name: 'Autosave' }).uncheck();
    const request = editor.waitForRequest('**/api/publish');
    await editor.route('**/api/publish', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ version: 1, replayed: false });
      await route.abort();
    }, { times: 1 });
    await noteBox(editor).press('Control+Enter');
    await expect(editor.locator('#alert')).toContainText('confirm publication');
    const data = (await request).postDataJSON();
    await withDatabase(sql => sql.begin(async tx => {
      // Creation and the unchanged save seed two receipts for this account.
      expect(await hasReceiptCapacity(tx, data.expectedAccount, 3, 600)).toBe(true);
      expect(await hasReceiptCapacity(tx, data.expectedAccount, 2, 600)).toBe(false);
    }));

    await visitor.goto(path);
    await visitor.getByRole('link', { name: 'Edit', exact: true }).click();
    await noteBox(visitor).fill(next);
    await expect(visitor.locator('#status')).toContainText('Live');
    expect(await (await visitor.request.get(path + '/raw')).text()).toBe(next);
    expect(await post(editor, data)).toMatchObject({ version: 1, replayed: true, url: body.url });
    expect((await post(editor, { ...data, source: next }, 'publish', 409)).code).toBe('request_reused');
    await change(page, 'Stop shared editing');
    await post(editor, data, 'publish', 404);
    expect(await versionCount(body.shareId)).toBe(2);
    const events = await withDatabase(sql => sql`select 1 from slip.publish_events where owner_id=${data.expectedAccount}`);
    expect(events).toHaveLength(1);
    observe('Two receipts reached the test cap. The visitor published version 2. Retry returned version 1, reuse returned 409 and revocation returned 404. Only creation charged the author.');
  } finally {
    await visitor.close();
    await editor.close();
  }
});
