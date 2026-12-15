import { expect, test } from '@playwright/test';
import { chooseAccess, enterSlug, noteBox, openComposer, openLinkSettings, publishAndWait } from '../support/composer.ts';
import { versionCount, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { change, privacy, secret, track } from '../support/shares.ts';

test('paste at a short address, then keep editing on a phone', async ({ page, browser }) => {
  expectation('An empty address stays free. A public paste and later edits go live without a click. Another browser reads only.');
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
    await expect.poll(async () => (await reader.request.get(path + '/raw')).text(), { timeout: 5000 }).toBe(first);
    await expect(page.locator('#status')).toContainText('Live');
    await expect(noteBox(page)).toBeEditable();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy link', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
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
    observe('Empty GET returned 404. Two saves produced two versions, a read-only pin and a read-only second browser at 375 px.');
  } finally {
    await reader.close();
  }
});

test('home waits for Publish, then the same browser opens the public editor', async ({ page }) => {
  expectation('Home stays a draft until Publish. The public address opens the editor with no shared caching.');
  await openComposer(page);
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

test('public autosave cancels for protected drafts or when switched off', async ({ page }) => {
  expectation('Turning off autosave, choosing protected access or changing the address cancels a pending public save.');
  for (const mode of ['link', 'private', 'manual', 'address']) {
    const path = '/share/cancel-' + mode;
    await openComposer(page, path);
    await expect(page.getByText(/Anything you enter here/)).toBeVisible();
    await openLinkSettings(page);
    await noteBox(page).fill(secret());
    if (mode === 'manual') await page.getByRole('checkbox', { name: 'Autosave' }).uncheck();
    else if (mode === 'address') await enterSlug(page, 'changed-address');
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
  expectation('Retry confirms the original version once, then saves later typing. The editor keeps keyboard focus.');
  const path = '/share/recover-public';
  await openComposer(page, path);
  const first = secret(), second = secret(), later = secret();
  await noteBox(page).fill(first);
  await expect(page.locator('#status')).toContainText('Live', { timeout: 4000 });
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
  await expect(page.locator('#alert')).toContainText('connection');
  await page.reload();
  await expect(noteBox(page)).toHaveValue(later);
  const autosave = page.getByRole('checkbox', { name: 'Autosave' });
  await autosave.uncheck();
  await autosave.check();
  await page.waitForTimeout(1600);
  await expect(page.locator('#status')).toContainText('Not confirmed');
  expect(await (await page.request.get(path + '/raw')).text()).toBe(second);
  await noteBox(page).press('Control+Enter');
  await expect.poll(async () => (await page.request.get(path + '/raw')).text()).toBe(later);
  await expect(noteBox(page)).toBeFocused();
  expect(await (await page.request.get(path + '/v/2/raw')).text()).toBe(second);
  expect((await page.request.get(path + '/v/4')).status()).toBe(404);
  observe('After reload and keyboard retry, version 2 held the uncertain save, version 3 held later typing and version 4 was absent.');
});

test('an offline first claim retries from the keyboard without leaving the editor', async ({ page, context }) => {
  expectation('A failed guest connection and a dropped first receipt keep the editor open. Retry claims one version.');
  const path = '/share/offline-first';
  const text = secret();
  await openComposer(page, path);
  await context.setOffline(true);
  await noteBox(page).fill(text);
  await expect(page.locator('#status')).toContainText('Offline');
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
  await noteBox(page).press('Control+Enter');
  await expect(page.locator('#status')).toContainText('Live');
  await expect(noteBox(page)).toBeEditable();
  expect(new URL(page.url()).pathname).toBe(path);
  expect((await page.request.get(path + '/v/2')).status()).toBe(404);
  observe('The first GET stayed missing while offline. Retrying the dropped response left one live version and an editable note.');
});

test('two automatic claims leave the losing draft available without retrying', async ({ page, browser }) => {
  expectation('Two browsers paste at one address. One claim succeeds. The other stops and keeps the text through reload.');
  const other = await browser.newPage();
  const path = '/share/quick-race';
  const pages = [page, other];
  const texts = [secret(), secret()];
  let attempts = 0;
  try {
    await Promise.all(pages.map(async p => {
      await openComposer(p, path);
      p.on('request', req => { if (new URL(req.url()).pathname === '/api/publish') attempts++; });
    }));
    const replies = pages.map(p => p.waitForResponse(res => new URL(res.url()).pathname === '/api/publish'));
    await Promise.all(pages.map((p, i) => noteBox(p).fill(texts[i])));
    const statuses = (await Promise.all(replies)).map(res => res.status());
    expect([...statuses].sort()).toEqual([200, 409]);
    const lost = statuses.indexOf(409);
    const tab = pages[lost];
    await expect(tab.locator('#slug-hint')).toContainText('taken');
    await tab.waitForTimeout(1800);
    expect(attempts).toBe(2);
    await tab.reload();
    await expect(noteBox(tab)).toHaveValue(texts[lost]);
    await tab.waitForTimeout(1600);
    expect(attempts).toBe(2);
    expect(await (await tab.request.get(path + '/raw')).text()).toBe(texts[1 - lost]);
    observe('Two automatic requests returned 200 and 409. No extra writes followed and both texts survived.');
  } finally {
    await other.close();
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
  const local = secret(), next = secret();
  try {
    await openComposer(page, path);
    const autosave = page.getByRole('checkbox', { name: 'Autosave' });
    await autosave.uncheck();
    await noteBox(page).fill(local);
    await page.waitForTimeout(1600);
    expect((await page.request.get(path)).status()).toBe(404);
    await autosave.check();
    await expect(page.locator('#status')).toContainText('Live');
    expect(await (await page.request.get(path + '/raw')).text()).toBe(local);
    await openLinkSettings(page);
    await noteBox(page).fill(next);
    await page.getByRole('checkbox', { name: 'Render as Markdown' }).check();
    await expect(page.locator('#status')).toContainText('Live');
    expect(await (await page.request.get(path + '/v/2/raw')).text()).toBe(next);
    expect((await page.request.get(path + '/v/3')).status()).toBe(404);
    observe('The address stayed free while off. Turning Autosave on created version 1. The formatted edit became version 2.');
  } finally {
    await clearGuestWrites(slug);
  }
});

for (const scenario of ['first', 'edit', 'visitor']) {
  test(`refresh before autosave resumes a public ${scenario} paste`, async ({ page, browser }) => {
    expectation('Refresh keeps the draft local until the editor reopens, then publishes it exactly once without more input.');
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
      if (existing) {
        await noteBox(author).fill(first);
        await expect(author.locator('#status')).toContainText('Live');
      }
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
      await page.clock.resume();
      await expect.poll(async () => (await reader.request.get(path + '/raw')).text(), { timeout: 5000 }).toBe(next);
      await reader.goto(path);
      await expect(reader.locator('#reader-note')).toHaveText(next);
      await expect(page.locator('#status')).toContainText('Live');
      expect((await reader.request.get(path + (existing ? '/v/3' : '/v/2'))).status()).toBe(404);
      observe('A separate browser read the recovered paste after refresh. No extra version appeared.');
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
    await noteBox(page).fill(secret());
    await expect(page.locator('#status')).toContainText('Live');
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
    expectation('Reopening the public editor recovers later typing without publishing a second version.');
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
    await expect(page.locator('#status')).toContainText('Live');
    await expect(noteBox(page)).toHaveValue(first);
    await openComposer(page, path);
    if (competing) {
      await expect(noteBox(page)).toHaveValue(existing);
      await openComposer(page, recovery);
    }
    await expect(noteBox(page)).toHaveValue(later);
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
  await openLinkSettings(page);
  await noteBox(page).fill(secret('**' + first + '**'));
  await markdown.check();
  await expect(page.locator('#status')).toContainText('Live');
  const reader = await page.context().newPage();
  await reader.goto(path + '/v/1');
  await expect(reader.locator('#reader-note strong')).toHaveText(first);
  await reader.close();
  expect(publishes).toBe(1);

  await page.route('**/api/publish', route => route.abort(), { times: 1 });
  await noteBox(page).fill(secret());
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await markdown.uncheck();
  await page.waitForTimeout(1600);
  expect(publishes).toBe(2);

  await openComposer(page, '/share/format-protected');
  await openLinkSettings(page);
  await chooseAccess(page, 'link');
  await noteBox(page).fill(secret());
  await markdown.check();
  await page.waitForTimeout(1600);
  expect(publishes).toBe(2);
  await clearGuestWrites('format-change');
  observe('Version 1 rendered bold text. Toggling Markdown made no further request after a dropped save or with link-only access.');
});
