import { expect, test, type Page } from '@playwright/test';
import {
  accessRadio, chooseAccess, enterSlug, noteBox, openComposer, openLinkSettings, publishAndWait,
  publishButton, slugBox, waitForSaved,
} from '../support/composer.ts';
import { versionCount, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { change, privacy, secret, track } from '../support/shares.ts';

async function publishAndEdit(page: Page, text: string) {
  await noteBox(page).fill(text);
  await publishButton(page).click();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(noteBox(page)).toBeEditable();
  await expect(noteBox(page)).toHaveValue(text);
}

test('publish at a short address, then keep editing on a phone', async ({ page, browser, baseURL }) => {
  expectation('Typing stays local until Publish. Edit enables public autosave. Another browser reads only.');
  const path = '/share/10000';
  const first = secret('Saturday walk');
  const next = secret('Saturday walk at ten');
  await page.setViewportSize({ width: 375, height: 812 });
  await openComposer(page, path);
  await noteBox(page).fill('  ');
  await page.waitForTimeout(1600);
  expect((await page.request.get(path)).status()).toBe(404);
  await noteBox(page).fill(first);
  const reader = await browser.newPage();
  try {
    await waitForSaved(page);
    await page.waitForTimeout(1600);
    expect((await reader.request.get(path + '/raw')).status()).toBe(404);
    await expect(page.locator('#issued-url')).toBeHidden();
    await page.bringToFront();
    await publishButton(page).click();
    await expect(page.locator('#issued-url')).toHaveValue(baseURL + path);
    expect(await (await reader.request.get(path + '/raw')).text()).toBe(first);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy share link', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(baseURL + path);
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(noteBox(page)).toBeEditable();
    await noteBox(page).press('Control+End');
    await noteBox(page).pressSequentially(' at ten', { delay: 40 });
    await expect(page.locator('#status')).toContainText('Saving');
    await expect(page.locator('#status')).toContainText('Live');
    await reader.goto(path);
    await expect(reader.locator('#reader-note')).toHaveText(next);
    await expect(noteBox(reader)).toHaveCount(0);
    await page.reload();
    await expect(noteBox(page)).toBeEditable();
    await expect(noteBox(page)).toHaveValue(next);
    await noteBox(page).fill(first);
    await noteBox(page).fill(next);
    await page.waitForTimeout(1600);
    expect((await reader.request.get(path + '/v/3')).status()).toBe(404);
    expect(await (await reader.request.get(path + '/v/1/raw')).text()).toBe(first);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(path + '/v/1');
    await expect(noteBox(page)).toHaveCount(0);
    await expect(page.locator('#reader-note')).toHaveText(first);
    observe('Blank and populated drafts returned 404. Publish and the next edit produced two versions, a read-only pin and a read-only second browser at 375 px.');
  } finally {
    await reader.close();
  }
});

test('home waits for Publish, then the same browser opens the public editor', async ({ page }) => {
  expectation('Home stays a draft until Publish. The public address opens the editor with no shared caching.');
  await openComposer(page);
  await expect(noteBox(page)).not.toHaveAccessibleDescription(/this version is published/i);
  await enterSlug(page, 'home-public');
  await noteBox(page).fill(secret());
  await page.waitForTimeout(1600);
  expect((await page.request.get('/share/home-public')).status()).toBe(404);
  const { body } = await publishAndWait(page);
  if (!('url' in body && body.url)) throw Error('Missing public link');
  track(body.url);
  privacy(await page.request.get(body.url));
  await page.goto(body.url);
  await expect(noteBox(page)).toBeEditable({ timeout: 3000 });
  const next = secret();
  await noteBox(page).fill(next);
  await expect.poll(async () => (await page.request.get('/share/home-public/raw')).text()).toBe(next);
  expect(await versionCount(body.shareId)).toBe(2);
  observe('Home required Publish, then reopening the public address saved version 2 without a click.');
});

test('changing access or the address keeps the draft local', async ({ page }) => {
  expectation('Choosing protected access or changing the address never submits a draft. Link-only edits require Publish.');
  for (const mode of ['link', 'private', 'address']) {
    const path = '/share/cancel-' + mode;
    await openComposer(page, path);
    await expect(page.getByRole('checkbox', { name: 'Autosave' })).toHaveCount(0);
    await openLinkSettings(page);
    await noteBox(page).fill(secret());
    if (mode === 'address') await enterSlug(page, 'changed-address');
    else await chooseAccess(page, mode === 'link' ? 'link' : 'private');
    const draft = await noteBox(page).inputValue();
    await page.reload();
    await expect(noteBox(page)).toHaveValue(draft);
    await page.waitForTimeout(1600);
    expect((await page.request.get(path)).status()).toBe(404);
    expect((await page.request.get('/share/changed-address')).status()).toBe(404);
    if (mode === 'link') {
      const { body } = await publishAndWait(page);
      if (!('url' in body && body.url)) throw Error('Missing link');
      track(body.url);
      await page.goto(body.url);
      await expect(noteBox(page)).toHaveCount(0);
      await openComposer(page, path + '/edit');
      await noteBox(page).fill(secret());
      await page.waitForTimeout(1600);
      expect(await versionCount(body.shareId)).toBe(1);
      expect((await publishAndWait(page)).status).toBe(200);
    }
  }
  observe('No automatic claims. Link-only editing required Publish.');
});

test('lost reply and later typing survive refresh', async ({ page }) => {
  expectation('Retry confirms only the original version. Later typing stays local until a second deliberate save.');
  const path = '/share/recover-public';
  await openComposer(page, path);
  const first = secret(), second = secret(), later = secret();
  await publishAndEdit(page, first);
  const attempts: unknown[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/publish') attempts.push(request.postDataJSON());
  });
  const committed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route('**/api/publish', async route => {
    const result = await route.fetch();
    expect(result.status()).toBe(200);
    committed.resolve();
    await release.promise;
    await route.abort();
  }, { times: 1 });
  await noteBox(page).fill(second);
  await committed.promise;
  await noteBox(page).fill(later);
  release.resolve();
  await expect(page.locator('#alert')).toContainText('Couldn’t confirm');
  await expect(page.locator('#status')).not.toContainText(/not saved/i);
  expect(await (await page.request.get(path + '/raw')).text()).toBe(second);
  await page.reload();
  await expect(noteBox(page)).toHaveValue(later);
  const autosave = page.getByRole('checkbox', { name: 'Autosave' });
  await autosave.uncheck();
  await autosave.check();
  await page.waitForTimeout(1600);
  await expect(page.locator('#status')).toContainText(/not confirmed/i);
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(await (await page.request.get(path + '/raw')).text()).toBe(second);
  expect(attempts).toHaveLength(1);
  const retry = page.waitForResponse('**/api/publish');
  await noteBox(page).press('Control+Enter');
  expect(await (await retry).json()).toMatchObject({ version: 2, replayed: true });
  await expect(page.getByRole('button', { name: 'Retry' })).toBeHidden();
  await page.waitForTimeout(1600);
  expect(attempts).toHaveLength(2);
  expect(attempts[1], 'Retry sends the original snapshot and request ID').toEqual(attempts[0]);
  await expect(noteBox(page)).toBeFocused();
  await expect(noteBox(page)).toHaveValue(later);
  expect(await (await page.request.get(path + '/raw')).text()).toBe(second);
  await noteBox(page).press('Control+Enter');
  await expect.poll(async () => (await page.request.get(path + '/raw')).text()).toBe(later);
  await expect(noteBox(page)).toBeFocused();
  expect(await (await page.request.get(path + '/v/2/raw')).text()).toBe(second);
  expect((await page.request.get(path + '/v/4')).status()).toBe(404);
  observe('Retry replayed version 2 with an identical request. Only a separate keyboard save created version 3. Version 4 was absent.');
});

test('an offline first claim retries from the keyboard without leaving the editor', async ({ page, context }) => {
  expectation('A failed guest connection and a dropped first receipt keep the editor open. Retry claims one version.');
  const path = '/share/offline-first';
  const text = secret();
  await openComposer(page, path);
  await context.setOffline(true);
  await noteBox(page).fill(text);
  await noteBox(page).press('Control+Enter');
  await expect(page.locator('#alert')).toContainText('Check your connection');
  await context.setOffline(false);
  expect((await page.request.get(path)).status()).toBe(404);
  await page.route('**/api/publish', async route => {
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await noteBox(page).press('Control+Enter');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.reload();
  await expect(noteBox(page)).toHaveValue(text);
  await page.route('**/api/publish', route => route.fulfill({
    status: 429, json: { code: 'rate_limited', unconfirmed: true },
  }), { times: 1 });
  await noteBox(page).press('Control+Enter');
  await expect(page.locator('#alert')).toContainText('Wait');
  await expect(page.locator('#status')).toContainText('Not confirmed');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await noteBox(page).press('Control+Enter');
  await expect(page.locator('#issued-url')).toHaveValue(new URL(path, page.url()).href);
  await expect(noteBox(page)).toHaveJSProperty('readOnly', true);
  expect(await (await page.request.get(path + '/raw')).text()).toBe(text);
  expect((await page.request.get(path + '/v/2')).status()).toBe(404);
  observe('The first GET stayed missing while offline. A throttled retry showed Not confirmed. The next retry returned one version and its confirmed URL.');
});

test('the losing writer can publish at a different address and copy its link', async ({ page, browser, baseURL }) => {
  expectation('Only Publish claims an address. A conflict keeps the draft and audience. The copied replacement URL opens the recovered note without changing the original.');
  const other = await browser.newPage();
  const reader = await browser.newPage();
  const path = '/share/quick-race';
  const replacement = 'quick-replacement';
  const newPath = '/share/' + replacement;
  const pages = [page, other];
  const texts = [secret(), secret()];
  let attempts = 0;
  try {
    await Promise.all(pages.map(async (p, i) => {
      await openComposer(p, path);
      p.on('request', req => { if (new URL(req.url()).pathname === '/api/publish') attempts++; });
      await noteBox(p).fill(texts[i]);
      await waitForSaved(p);
    }));
    await page.waitForTimeout(1600);
    expect(attempts).toBe(0);
    expect((await reader.request.get(path)).status()).toBe(404);
    // Hold each claim until both requests have left the editors.
    const release = Promise.withResolvers<void>();
    let waiting = 0;
    for (const p of pages) {
      await p.route('**/api/publish', async route => {
        if (++waiting === pages.length) release.resolve();
        await release.promise;
        await route.continue();
      }, { times: 1 });
    }
    const replies = await Promise.all(pages.map(publishAndWait));
    for (const { body } of replies) if ('url' in body && body.url) track(body.url);
    const statuses = replies.map(reply => reply.status);
    expect([...statuses].sort()).toEqual([200, 409]);
    const lost = statuses.indexOf(409);
    const tab = pages[lost];
    expect(replies[lost].body).toMatchObject({ code: 'slug_taken' });
    await expect(tab.locator('#slug-hint')).toContainText('taken');
    await expect(slugBox(tab)).toBeEditable();
    await expect(noteBox(tab)).toHaveValue(texts[lost]);
    await expect(accessRadio(tab, 'public')).toBeChecked();
    await tab.waitForTimeout(1800);
    expect(attempts).toBe(2);
    await tab.reload();
    await expect(noteBox(tab)).toHaveValue(texts[lost]);
    await openLinkSettings(tab);
    await expect(accessRadio(tab, 'public')).toBeChecked();
    await expect(slugBox(tab)).toHaveValue('quick-race');
    await tab.waitForTimeout(1600);
    expect(attempts).toBe(2);

    await enterSlug(tab, replacement);
    await slugBox(tab).press('Enter');
    await expect(noteBox(tab)).toBeFocused();
    await waitForSaved(tab);
    await tab.waitForTimeout(1600);
    expect(attempts).toBe(2);
    expect((await reader.request.get(newPath)).status()).toBe(404);
    await expect(noteBox(tab)).toHaveValue(texts[lost]);
    await expect(accessRadio(tab, 'public')).toBeChecked();
    await expect(tab.locator('#issued-url')).toBeHidden();
    await tab.bringToFront();
    await tab.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const confirmed = await publishAndWait(tab);
    expect(confirmed.status).toBe(200);
    if ('url' in confirmed.body && confirmed.body.url) track(confirmed.body.url);
    expect(confirmed.body).toMatchObject({ slug: replacement, version: 1, visibility: 'public' });
    expect(attempts).toBe(3);
    await expect(tab.locator('#issued-url')).toHaveValue(baseURL + newPath);
    await expect(tab.locator('#issued-url')).toBeVisible();
    await tab.getByRole('button', { name: 'Copy share link', exact: true }).click();
    await expect.poll(() => tab.evaluate(() => navigator.clipboard.readText())).toBe(baseURL + newPath);
    const copied = await tab.evaluate(() => navigator.clipboard.readText());
    await reader.goto(copied);
    await expect(reader.locator('#reader-note')).toHaveText(texts[lost]);
    await expect(noteBox(reader)).toHaveCount(0);
    expect(await (await reader.request.get(path + '/raw')).text()).toBe(texts[1 - lost]);
    expect((await reader.request.get(path + '/v/2')).status()).toBe(404);
    observe('Two publishes returned 200 and 409. Reload and address editing sent no requests. A third publish issued a working link to the recovered text. The original still had its first version.');
  } finally {
    await reader.close();
    await other.close();
    await clearGuestWrites(replacement);
  }
});

// Guest writes share one quota across the suite. Each browser here writes to just one fixture.
async function clearGuestWrites(slug: string) {
  await withDatabase(sql => sql`
    delete from slip.publish_events where owner_id in (
      select r.owner_id from slip.publish_receipts r
      join slip.shares s on s.id = r.share_id where s.slug = ${slug}
    )`);
}

test('turning Autosave back on publishes the local edit without more typing', async ({ page }) => {
  expectation('Autosave waits while off, then saves the local text once. Changing format keeps the next edit scheduled.');
  const slug = 'resume-autosave';
  const path = '/share/' + slug;
  const first = secret(), local = secret(), next = secret();
  try {
    await openComposer(page, path);
    await publishAndEdit(page, first);
    const autosave = page.getByRole('checkbox', { name: 'Autosave' });
    await noteBox(page).fill(local);
    await autosave.uncheck();
    await page.waitForTimeout(1600);
    expect(await (await page.request.get(path + '/raw')).text()).toBe(first);
    await autosave.check();
    await expect(page.locator('#status')).toContainText('Live');
    expect(await (await page.request.get(path + '/raw')).text()).toBe(local);
    await openLinkSettings(page);
    await noteBox(page).fill(next);
    await page.getByRole('checkbox', { name: 'Render as Markdown' }).check();
    await expect(page.locator('#status')).toContainText('Live');
    expect(await (await page.request.get(path + '/v/3/raw')).text()).toBe(next);
    expect((await page.request.get(path + '/v/4')).status()).toBe(404);
    observe('Switching off Autosave canceled the scheduled edit. Turning it on created version 2. The formatted edit became version 3.');
  } finally {
    await clearGuestWrites(slug);
  }
});

for (const scenario of ['first', 'edit', 'visitor']) {
  test(`refresh keeps a public ${scenario} paste local`, async ({ page, browser }) => {
    expectation('Refresh keeps the recovered paste local, even after reopening the editor. Explicit submission publishes it once.');
    const existing = scenario !== 'first';
    const slug = 'refresh-' + scenario;
    const path = '/share/' + slug;
    const first = secret(), next = secret();
    const reader = await browser.newPage();
    try {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.clock.install();
      const author = scenario === 'visitor' ? reader : page;
      await openComposer(author, path);
      if (existing) await publishAndEdit(author, first);
      if (scenario === 'visitor') {
        await author.goto('/my-shares/' + slug);
        await change(author, 'Allow anyone with this public link to edit');
        await page.goto(path);
        await page.getByRole('link', { name: 'Edit', exact: true }).click();
        await expect(noteBox(page)).toBeEditable();
        await reader.context().clearCookies();
      }
      await page.bringToFront();
      await page.evaluate(text => navigator.clipboard.writeText(text), next);
      await page.clock.pauseAt(new Date(Date.now() + 5000));
      await noteBox(page).selectText();
      await noteBox(page).press('Control+v');
      await expect(noteBox(page)).toHaveValue(next);
      await page.reload();
      if (scenario === 'visitor') await page.getByRole('link', { name: 'Edit', exact: true }).click();
      await expect(noteBox(page)).toHaveValue(next);
      await expect(page.locator('#settings-toggle')).toBeEnabled();
      const before = await reader.request.get(path + '/raw');
      if (existing) expect(await before.text()).toBe(first);
      else expect(before.status()).toBe(404);
      await page.clock.fastForward(1600);
      const after = await reader.request.get(path + '/raw');
      if (existing) expect(await after.text()).toBe(first);
      else expect(after.status()).toBe(404);
      await page.clock.resume();
      await publishButton(page).click();
      await expect.poll(async () => (await reader.request.get(path + '/raw')).text(), { timeout: 5000 }).toBe(next);
      await reader.goto(path);
      await expect(reader.locator('#reader-note')).toHaveText(next);
      expect((await reader.request.get(path + (existing ? '/v/3' : '/v/2'))).status()).toBe(404);
      observe('The recovered paste stayed local until a click. A separate browser then read it. No extra version appeared.');
    } finally {
      await reader.close();
      await clearGuestWrites(slug);
    }
  });
}

test('refresh keeps a stale public draft for review without retrying', async ({ page, browser }) => {
  expectation('A newer public version blocks recovery from publishing the older draft.');
  const slug = 'refresh-conflict';
  const path = '/share/' + slug;
  const local = secret(), newer = secret();
  const visitor = await browser.newPage();
  try {
    await page.clock.install();
    await openComposer(page, path);
    await publishAndEdit(page, secret());
    await page.goto('/my-shares/' + slug);
    await change(page, 'Allow anyone with this public link to edit');
    await openComposer(page, path);
    await page.clock.pauseAt(new Date(Date.now() + 5000));
    let attempts = 0;
    page.on('request', req => { if (new URL(req.url()).pathname === '/api/publish') attempts++; });
    await noteBox(page).fill(local);
    await visitor.goto(path);
    await visitor.getByRole('link', { name: 'Edit', exact: true }).click();
    await noteBox(visitor).fill(newer);
    await expect(visitor.locator('#status')).toContainText('Live');
    await page.reload();
    await expect(page.locator('#alert')).toContainText('Version 2');
    await expect(noteBox(page)).toHaveValue(local);
    const autosave = page.getByRole('checkbox', { name: 'Autosave' });
    await autosave.uncheck();
    await autosave.check();
    await page.clock.fastForward(1600);
    expect(await (await visitor.request.get(path + '/raw')).text()).toBe(newer);
    expect(attempts).toBe(0);
    observe('Version 2 stayed public. The older draft remained visible with a conflict and sent no request.');
  } finally {
    await visitor.close();
    await clearGuestWrites(slug);
  }
});

for (const competing of [false, true]) {
  const title = 'settling a first claim keeps another tab’s later draft local';
  test(competing ? title + ' alongside an existing edit' : title, async ({ page, context }) => {
    expectation('The second tab’s draft stays at its recovery URL, separate from the public editor and any other edits.');
    const slug = competing ? 'competing-claim' : 'tab-claim';
    const path = '/share/' + slug;
    const existing = secret();
    const first = secret(), later = secret();
    const committed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/api/publish', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committed.resolve();
      await release.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await openComposer(page, path);
    await noteBox(page).fill(first);
    await publishButton(page).click();
    await committed.promise;
    const recovery = page.url();
    try {
      const other = await context.newPage();
      await openComposer(other, recovery);
      await expect(noteBox(other)).toHaveValue(first);
      await expect(other.getByRole('button', { name: 'Retry' })).toBeVisible();
      await noteBox(other).fill(later);
      await expect.poll(() => other.evaluate(key => localStorage.getItem(key), 'slip:unsaved:new:' + slug)).toBeNull();
      await other.reload();
      await expect(noteBox(other)).toHaveValue(later);
      if (competing) {
        await openComposer(other, path);
        await other.getByRole('checkbox', { name: 'Autosave' }).uncheck();
        await noteBox(other).fill(existing);
        await expect(other.locator('#status')).toContainText('Not live');
      }
      await other.close();
    } finally {
      release.resolve();
    }
    await expect(page.locator('#issued-url')).toHaveValue(new URL(path, page.url()).href);
    await expect(noteBox(page)).toHaveValue(first);
    await page.getByRole('link', { name: 'Continue draft' }).click();
    await expect(page).toHaveURL(recovery);
    await expect(noteBox(page)).toHaveValue(later);
    await openComposer(page, path);
    await expect(noteBox(page)).toHaveValue(competing ? existing : first);
    await page.waitForTimeout(1600);
    expect(await (await page.request.get(path + '/v/1/raw')).text()).toBe(first);
    expect((await page.request.get(path + '/v/2')).status()).toBe(404);
    await clearGuestWrites(slug);
    observe('The second tab reopened its saved text before confirmation. After confirmation the editor recovered it and only version 1 was live.');
  });
}

test('Markdown reschedules dirty public text but leaves protected and pending drafts local', async ({ page }) => {
  expectation('A format change publishes dirty public text and makes no request for protected or uncertain drafts.');
  const markdown = page.getByRole('checkbox', { name: 'Render as Markdown' });
  const path = '/share/format-change';
  const first = secret();
  let publishes = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/publish') publishes++;
  });
  await openComposer(page, path);
  await publishAndEdit(page, secret());
  await openLinkSettings(page);
  await noteBox(page).fill(secret('**' + first + '**'));
  await markdown.check();
  await expect(page.locator('#status')).toContainText('Live');
  const reader = await page.context().newPage();
  await reader.goto(path + '/v/2');
  await expect(reader.locator('#reader-note strong')).toHaveText(first);
  await reader.close();
  expect(publishes).toBe(2);

  await page.route('**/api/publish', route => route.abort(), { times: 1 });
  await noteBox(page).fill(secret());
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await markdown.uncheck();
  await page.waitForTimeout(1600);
  expect(publishes).toBe(3);

  await openComposer(page, '/share/format-protected');
  await openLinkSettings(page);
  await chooseAccess(page, 'link');
  await noteBox(page).fill(secret());
  await markdown.check();
  await page.waitForTimeout(1600);
  expect(publishes).toBe(3);
  await clearGuestWrites('format-change');
  observe('Version 2 rendered bold text. Toggling Markdown made no further request after a dropped save or with link-only access.');
});
