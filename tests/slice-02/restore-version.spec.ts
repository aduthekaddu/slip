import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { withDatabase } from '../support/db.ts';
import { alertLine, noteBox, openComposer, waitForSaved } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { matrix, post, secret, twoVersions } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

for (const visibility of ['public', 'link'] as const)
  test('restore ' + visibility + ' history without replacing the local edit', async ({ browser, context, baseURL }) => {
    expectation(
      'Append 3 with 1’s format. Keep 1 and 2 immutable, including timestamps, and the unsent draft on base 2.',
    );
    const { page } = await signIn(context, 'restore');
    const { slug, path, first, latest, shareId, url, restore } = await twoVersions(page, visibility);
    const guest = await browser.newPage(),
      other = await browser.newContext();
    const stranger = await signIn(other, 'foreign');
    const rows = () =>
      withDatabase(
        (sql) =>
          sql`select number,source,format,published_at from slip.versions where share_id=${shareId} order by number`,
      );
    const before = await rows();
    const edit = '/share/' + slug + '/edit';
    await openComposer(page, edit);
    const draft = secret();
    await noteBox(page).fill(draft);
    await waitForSaved(page);
    await page.goto(path);
    await expect(page.locator('#reader-note')).toHaveText(first);
    await page.getByRole('button', { name: 'Restore version 1' }).click();
    await expect(page.locator('.metadata')).toContainText('Version 3');
    const after = await rows();
    expect(after.length).toBe(3);
    expect(JSON.stringify(before) === JSON.stringify(after.slice(0, 2))).toBe(true);
    expect(after[2]?.format).toBe('markdown');
    expect(after[2]?.source === first).toBe(true);
    await matrix(
      [page, guest, stranger.page],
      slug,
      visibility === 'link' ? url : baseURL + '/l/' + 'x'.repeat(32),
      visibility,
      first,
    );
    expect((await (await guest.request.get(url + '/v/2/raw')).text()) === latest).toBe(true);
    await openComposer(page, edit);
    await expect(noteBox(page)).toHaveValue(draft);
    await expect(alertLine(page)).toContainText('Version 3');
    await post(stranger.page, restore, 'publish', 404);
    await post(page, { ...restore, base: 3, fromVersion: 99 }, 'publish', 404);
    await post(page, { ...restore, base: 3, fromVersion: 3 }, 'publish', 422);
    for (const extra of [{ source: secret() }, { format: 'plain' }, { visibility: 'link' }])
      await post(page, { ...restore, ...extra, requestId: randomUUID() }, 'publish', 400);
    observe('3 versions, unchanged earlier dates and draft, foreign and malformed restores refused');
    await guest.close();
    await other.close();
  });
