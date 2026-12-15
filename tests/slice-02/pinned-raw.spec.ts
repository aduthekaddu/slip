import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { chooseAccess, enterSlug, noteBox, openComposer, openSignIn, publishAndWait } from '../support/composer.ts';
import { signInLink, uniqueEmail } from '../support/inbox.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { withDatabase } from '../support/db.ts';

test('pin the first version and read both sources byte for byte', async ({ browser, page }) => {
  expectation('Each latest URL shows version 2. Pin 1 retains its date, URL and exact raw bytes.');
  for (const visibility of ['public', 'link'] as const) {
    const slug = randomUUID();
    const sources = ['\n# **café**\tα\n', 'Second line\n\n'];
    for (const text of sources) recordSensitive('source', text.trim());
    await openComposer(page);
    await noteBox(page).fill(sources[0]!);
    await enterSlug(page, slug);
    await chooseAccess(page, visibility);
    if (visibility === 'public') {
      const email = uniqueEmail('pin');
      page.on('request', (r) => {
        const code = new URL(r.url()).searchParams.get('code');
        if (code) recordSensitive('sign-in link', code);
      });
      await openSignIn(page);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByRole('button', { name: 'Send sign-in link' }).click();
      await expect(page.locator('#sent')).toBeVisible();
      await page.goto(await signInLink(email));
      for (const c of await page.context().cookies()) recordSensitive('cookie', c.value);
      await expect(noteBox(page)).toHaveValue(sources[0]!);
    }
    const { body } = await publishAndWait(page);
    if (!('url' in body && body.url)) throw Error('missing URL');
    const url = body.url;
    recordSensitive('share link', url);
    if (visibility === 'link') recordSensitive('token', new URL(url).pathname.slice(3));
    const popup = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'Open', exact: true }).click();
    const editor = await popup;
    if (visibility === 'link') {
      await editor.goto('/share/' + slug);
      await editor.getByRole('link', { name: 'Edit', exact: true }).click();
    }
    await expect(noteBox(editor)).toBeEditable();
    await noteBox(editor).fill(sources[1]!);
    if (visibility === 'link') expect((await publishAndWait(editor)).status).toBe(200);
    else await expect(editor.locator('#status')).toContainText('Live');
    await editor.close();
    const guest = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
    const latest = await guest.request.get(url, { maxRedirects: 0 });
    expect((await latest.text()).includes(sources[1]!)).toBe(true);
    const pin = await guest.request.get(url + '/v/1', { maxRedirects: 0 });
    observe(visibility + ' latest ' + latest.status() + ', pin ' + pin.status());
    expect(pin.status()).toBe(200);
    const dates = await withDatabase(
      (sql) => sql`select published_at from slip.versions where share_id = ${body.shareId} order by number`,
    );
    for (const [i, response] of [pin, latest].entries()) {
      const path = url + (i ? '' : '/v/1');
      expect((await response.text()).includes(sources[i]!)).toBe(true);
      await guest.goto(path);
      await expect(guest.locator('.metadata')).toContainText('Version ' + (i + 1));
      await expect(guest.locator('time')).toHaveAttribute('datetime', dates[i]!.published_at.toISOString());
      const raw = await guest.request.get(path + '/raw', { maxRedirects: 0 });
      expect(raw.status()).toBe(200);
      expect((await raw.body()).equals(Buffer.from(sources[i]!))).toBe(true);
    }
    await guest.goto(url + '/v/1?test=1#top');
    await guest.getByRole('button', { name: 'Copy version link' }).click();
    await expect
      .poll(async () => (await guest.evaluate(() => navigator.clipboard.readText())) === url + '/v/1')
      .toBe(true);
    await guest.goto(await guest.evaluate(() => navigator.clipboard.readText()));
    await expect(guest.locator('.metadata')).toContainText('Version 1');
    await guest.close();
    observe(visibility + ' dates, pin clipboard and both raw sources match');
  }
});
