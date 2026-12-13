import { expect, test } from '@playwright/test';
import { isPublished, noteBox, openComposer, openLinkSettings, publishAndWait } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { markdown, secret, track } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

test('resolve Markdown references across the published document', async ({ browser, context }) => {
  expectation('Full, collapsed and shortcut links use the first matching definition and the inline URL policy. Raw bytes stay exact.');
  const { page } = await signIn(context, 'references');
  const source = secret([
    '> [**Documentation**][DOCS] and [Docs][]',
    '',
    '[docs] [Contact][mail] [Local][relative] ![Diagram][docs]',
    '',
    '[docs]: https://example.test/guide',
    '[Docs]: https://example.test/duplicate',
    '[mail]: mailto:reader@example.test',
    '[relative]: /guide',
    '',
  ].join('\n'));
  await openComposer(page);
  await openLinkSettings(page);
  await markdown(page).check();
  await noteBox(page).fill(source);
  const { body } = await publishAndWait(page);
  if (!isPublished(body) || !body.url) throw Error('Missing published link.');
  track(body.url);
  const guest = await browser.newPage({ javaScriptEnabled: false });
  await guest.goto(body.url);
  const note = guest.locator('#reader-note');
  const raw = await guest.request.get(body.url + '/raw');
  expect(raw.status()).toBe(200);
  expect((await raw.body()).equals(Buffer.from(source))).toBe(true);
  const links = note.getByRole('link');
  observe('Raw bytes match. Rendered reference links: ' + await links.count());
  await expect(links, 'render all three allowed references').toHaveCount(3);
  await expect(links).toHaveText(['Documentation', 'Docs', 'docs']);
  await expect(note.locator('blockquote a strong')).toHaveText('Documentation');
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('href', 'https://example.test/guide');
    await expect(link).toHaveAttribute('rel', 'noreferrer');
  }
  await expect(note).toContainText('Contact Local Diagram');
  await expect(note.locator('img')).toHaveCount(0);
  await expect(note).not.toContainText('example.test');
  observe('First definition wins across cases and blocks. Mail, relative and image references remain text.');
  await guest.close();
});
