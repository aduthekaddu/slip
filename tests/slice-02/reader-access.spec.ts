import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { rowCounts } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { matrix, post, privacy, secret } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

test('reader access and copying from a still open latest page', async ({ browser, context, baseURL }) => {
  expectation('Current access gates every route. An open reader copies the displayed selection after an edit.');
  const { page } = await signIn(context, 'reader');
  const other = await browser.newContext();
  const stranger = await signIn(other, 'other');
  const guest = await browser.newPage({ permissions: ['clipboard-write', 'clipboard-read'] });
  for (const visibility of ['public', 'link']) {
    const slug = randomUUID(),
      source = secret();
    const { shareId, url } = await post(page, { kind: 'create', slug, source, visibility, requestId: randomUUID() });
    const unknown = baseURL + '/l/' + randomUUID().replaceAll('-', '');
    await matrix(
      [page, stranger.page, guest],
      slug,
      visibility === 'link' ? url : unknown,
      visibility === 'link' ? 'link' : 'public',
      source,
    );
    const before = await rowCounts();
    for (const n of ['0', '01', '2147483648', '2', '-1', '1.5'])
      for (const suffix of ['', '/raw']) {
        const r = await guest.request.get(url + '/v/' + n + suffix, { maxRedirects: 0 });
        expect(r.status()).toBe(404);
        privacy(r);
        expect((await r.text()).includes(source)).toBe(false);
      }
    for (const path of ['/l/bad/unknown', '/share/unknown/unmatched', '/api/shares/none']) {
      const r = await guest.request.get(path, { maxRedirects: 0 });
      expect(r.status()).toBe(404);
      privacy(r);
    }
    expect(await rowCounts()).toEqual(before);
    await guest.goto(url + '?query=1#abc');
    await post(page, { kind: 'edit', shareId, source: secret(), base: 1, requestId: randomUUID() });
    for (const [name, expected] of [
      ['Copy text', source],
      ['Copy version link', url + '/v/1'],
    ] as const) {
      await guest.getByRole('button', { name, exact: true }).click();
      await expect
        .poll(async () => (await guest.evaluate(() => navigator.clipboard.readText())) === expected)
        .toBe(true);
    }
    observe(visibility + ' copy actions select version 1 after edit, invalid pins refused');
  }
  await guest.close();
  await other.close();
});
