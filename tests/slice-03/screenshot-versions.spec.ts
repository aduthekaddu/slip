import { test, expect } from '@playwright/test';
import { openComposer, openLinkSettings, chooseAccess } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { markdown, post, secret } from '../support/shares.ts';
import { randomUUID } from 'node:crypto';
import { withDatabase } from '../support/db.ts';
for (const access of ['public', 'link'] as const)
  test('restore original images on ' + access, async ({ context, browser }) => {
    expectation(
      'Plain A and Markdown B retain their text and bytes. Restore reuses A. Pins never serve the other version’s image.',
    );
    const { page } = await signIn(context, 'versions');
    await openLinkSettings(page);
    await chooseAccess(page, access);
    const a = await attach(page);
    const { url, slug, shareId } = await publishImage(page);
    const edit = { kind: 'edit', shareId, base: 1, requestId: randomUUID(), format: 'plain', source: secret() };
    expect((await post(page, edit, 'publish', 409)).code).toBe('refresh_required');
    await openComposer(page, '/share/' + slug + '/edit');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await openLinkSettings(page);
    await markdown(page).check();
    const b = await attach(page, 'red');
    await publishImage(page);
    expect((await post(page, { ...edit, images: [] }, 'publish', 409)).code).toBe('conflict');
    await page.goto('/my-shares/' + slug + '?version=1');
    await page.locator('#restore').click();
    await expect(page.locator('#history')).toHaveAttribute('data-base', '3');
    const reader = await browser.newPage({ javaScriptEnabled: false });
    const ids: string[] = [];
    for (const [i, item] of [a, b, a].entries()) {
      const pin = url + '/v/' + (i + 1);
      await reader.goto(pin);
      await expect(reader.getByText('Report', { exact: true })).toHaveCount(0);
      const image = reader.locator('#reader-note img');
      expect((await image.getAttribute('alt')) === item.label).toBe(true);
      const src = await image.getAttribute('src');
      ids.push(src!.split('/').pop()!);
      expect(src!.startsWith(new URL(pin).pathname + '/images/')).toBe(true);
      expect((await (await reader.request.get(src!)).body()).equals(item.bytes)).toBe(true);
      expect((await (await reader.request.get(pin + '/raw')).text()) === item.source).toBe(true);
    }
    expect(ids[0] === ids[2] && ids[0] !== ids[1]).toBe(true);
    for (const v of [1, 2])
      expect((await reader.request.get(url + '/v/' + v + '/images/' + ids[2 - v])).status()).toBe(404);
    expect(
      (await withDatabase((sql) => sql`select 1 from slip.screenshots where share_id=${shareId}`)).length,
    ).toBe(2);
    observe(
      'Three versions and two immutable objects. Exact raw, alt and bytes matched. Wrong membership and stale edits refused.',
    );
  });
