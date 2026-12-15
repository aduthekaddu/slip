import { test, expect } from '@playwright/test';
import { openComposer, openSignIn, publishButton } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage, alt } from '../support/screens.ts';
import { authenticate } from '../support/shares.ts';
import { uniqueEmail } from '../support/inbox.ts';
import { withDatabase } from '../support/db.ts';
for (const lost of [false, true])
  test('retry upload ' + (lost ? 'after acceptance' : 'before delivery'), async ({ page }) => {
    expectation('File-only publish survives interrupted upload or lost reply. One object and one version.');
    await openComposer(page);
    const { label, bytes } = await attach(page, 'teal', '');
    await openSignIn(page);
    await authenticate(page, uniqueEmail('upload'));
    await page.route(
      '**/api/shares/uploads',
      async (route) => {
        if (lost) expect((await route.fetch()).status()).toBe(200);
        await route.abort();
      },
      { times: 1 },
    );
    await publishButton(page).click();
    await expect(page.locator('#alert')).not.toBeEmpty();
    await openComposer(page);
    expect((await alt(page).inputValue()) === label).toBe(true);
    const share = await publishImage(page);
    expect(share.version).toBe(1);
    await page.goto(share.url + '?read');
    const src = await page.locator('#reader-note img').getAttribute('src');
    expect((await (await page.request.get(src!)).body()).equals(bytes)).toBe(true);
    const rows = await withDatabase(
      (sql) =>
        sql`select 1 from slip.screenshots i join storage.objects o on i.object_key=o.name where share_id=${share.shareId}`,
    );
    expect(rows.length).toBe(1);
    observe('Retried from a saved file. Exactly one version, one stored image and matching reader bytes.');
  });
