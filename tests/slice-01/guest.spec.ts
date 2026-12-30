import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  chooseAccess, enterSlug, noteBox, openComposer, openLinkSettings, publishAndWait,
  publishButton, slugBox, slugHint, waitForSaved,
} from '../support/composer.ts';
import { versionCount } from '../support/db.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { post, secret, track } from '../support/shares.ts';

test('guest link stays separate and management stays in one browser', async ({ page, browser }) => {
  expectation('A guest can manage a Link-only note. Its reserved slug cannot reveal or replace it.');
  const original = secret();
  await openComposer(page);
  await noteBox(page).fill(original);
  await waitForSaved(page);
  await openComposer(page, '/share/guest-link');
  await expect(noteBox(page)).toHaveValue('');
  const source = secret();
  await noteBox(page).fill(source);
  await openLinkSettings(page);
  await chooseAccess(page, 'link');
  await waitForSaved(page);
  await page.reload();
  await expect(noteBox(page)).toHaveValue(source);
  await expect(page.locator('#access-label')).toHaveText('Link-only');
  const { body } = await publishAndWait(page);
  if (!('url' in body && body.url)) throw Error('No guest link issued');
  track(body.url);
  expect(/^\/l\/[\w-]{32}$/.test(new URL(body.url).pathname)).toBe(true);
  await expect(page.locator('#issued')).toContainText('this browser');
  const fresh = await browser.newPage();
  try {
    for (const p of [page, fresh]) {
      expect((await p.request.get('/share/guest-link/raw')).status()).toBe(404);
      const denied = await p.request.get('/share/guest-link');
      expect(denied.status()).toBe(404);
      expect(await denied.text() === await (await p.request.get('/share/unused')).text()).toBe(true);
    }
    await fresh.goto(body.url);
    expect((await fresh.locator('#reader-note').innerText()) === source).toBe(true);
    expect((await fresh.goto('/my-shares/guest-link'))?.status()).toBe(404);
    await openComposer(fresh, '/share/guest-link');
    const other = secret();
    await noteBox(fresh).fill(other);
    const claim = await publishAndWait(fresh);
    expect(claim.status).toBe(409);
    await expect(slugHint(fresh)).toContainText('taken');
    await expect(noteBox(fresh)).toHaveValue(other);
    await fresh.getByRole('button', { name: 'Use a generated address' }).click();
    await expect(slugBox(fresh)).toHaveValue('');
    await waitForSaved(fresh);
    await expect(fresh.locator('#issued')).toBeHidden();
    const replacement = await publishAndWait(fresh);
    if (!('url' in replacement.body && replacement.body.url)) throw Error('No replacement link');
    track(replacement.body.url);
    expect(replacement.body.slug).not.toBe('guest-link');
    expect(await (await page.request.get(replacement.body.url + '/raw')).text() === other).toBe(true);
    expect(await (await fresh.request.get(body.url + '/raw')).text() === source).toBe(true);
    expect((await fresh.goto('/share/guest-link/edit'))?.status()).toBe(404);
    await page.goto('/my-shares');
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(noteBox(page)).toHaveValue(source);
    await noteBox(page).fill(secret());
    expect((await publishAndWait(page)).status).toBe(200);
    expect(await versionCount(body.shareId)).toBe(2);
    await openComposer(page);
    await expect(noteBox(page)).toHaveValue(original);
    observe('The short path returned the generic 404. Another browser read the token but could not replace or edit. My shares published version 2.');
  } finally {
    await fresh.close();
  }
});

test('guest claim race', async ({ page, browser }) => {
  expectation('Two separate guest drafts can request one slug. The loser keeps their text and can choose a different URL.');
  const other = await browser.newPage();
  try {
    const pages = [page, other];
    const notes = [secret(), secret()];
    await Promise.all(pages.map(async (p, i) => {
      await openComposer(p, '/share/guest-race');
      await noteBox(p).fill(notes[i]);
    }));
    const replies = await Promise.all(pages.map(p => publishAndWait(p)));
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    const loser = replies.findIndex(r => r.status === 409);
    await expect(slugHint(pages[loser])).toContainText('taken');
    await pages[loser].reload();
    await openLinkSettings(pages[loser]);
    await expect(noteBox(pages[loser])).toHaveValue(notes[loser]);
    await expect(slugBox(pages[loser])).toHaveValue('guest-race');
    await enterSlug(pages[loser], 'guest-retry');
    expect((await publishAndWait(pages[loser])).status).toBe(200);
    expect(await (await page.request.get('/share/guest-race/raw')).text() === notes[1 - loser]).toBe(true);
    observe('One 200, one 409, one successful publish to a different URL.');
  } finally {
    await other.close();
  }
});

test('guest retry and limits', async ({ page }) => {
  expectation('The same receipt survives a lost response and the write limit. Private requires an account.');
  await openComposer(page);
  await noteBox(page).fill(secret());
  await openLinkSettings(page);
  await chooseAccess(page, 'private');
  await publishButton(page).click();
  await expect(page.locator('#email')).toBeFocused();
  await page.locator('#cancel-signin').click();
  await openLinkSettings(page);
  await chooseAccess(page, 'link');
  const request = page.waitForRequest('**/api/publish');
  await page.route('**/api/publish', async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await publishButton(page).click();
  await expect(page.locator('#alert')).toContainText('confirm publication');
  const data = (await request).postDataJSON();
  await page.reload();
  await waitForSaved(page);
  const { body } = await publishAndWait(page);
  if (!('url' in body && body.url && body.replayed)) throw Error('Expected a replay');
  track(body.url);
  const cookies = await page.context().cookies();
  expect(cookies.some(c => c.httpOnly && c.sameSite === 'Lax')).toBe(true);
  const html = await page.content();
  for (const cookie of cookies) {
    recordSensitive('cookie', cookie.value);
    expect(html.includes(cookie.value)).toBe(false);
  }
  const create = () => ({ ...data, requestId: randomUUID(), slug: randomUUID() });
  await post(page, { ...create(), visibility: 'private' }, 'publish', 401);
  await post(page, { shareId: body.shareId, action: 'visibility', visibility: 'private', policyRevision: 0 }, 'shares/access', 401);
  await post(page, { ...data, source: secret() }, 'publish', 409);
  for (let i = 1; i < 5; i++) await post(page, create());
  await post(page, create(), 'publish', 429);
  expect((await post(page, data)).url === body.url).toBe(true);
  expect(await versionCount(body.shareId)).toBe(1);
  observe('Private required email. Five writes passed, the sixth returned 429, and retry still returned the original link and one version.');
});

test('long quick address with zoom and keyboard', async ({ page }) => {
  expectation('A long address wraps, keeps the note usable and displays a visible keyboard focus at 200% zoom.');
  await page.setViewportSize({ width: 750, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  const slug = 'w'.repeat(64);
  await openComposer(page, '/share/' + slug);
  await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
  await noteBox(page).press('Tab');
  await expect(page.locator('#settings-toggle')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(slugBox(page)).toHaveValue(slug);
  await expect(page.locator('#draft-address')).toContainText(slug);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(publishButton(page)).toBeFocused();
  await expect(publishButton(page)).not.toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Enter');
  await expect(noteBox(page)).toBeFocused();
  await expect(page.locator('#note-error')).toContainText('Write something');
  observe('The 64-character address fit with no horizontal overflow. Tab, Enter and Escape reached settings, Publish and the blank note warning.');
});
