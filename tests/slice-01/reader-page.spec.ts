import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { chooseAccess, enterSlug, isPublished, noteBox, openComposer, publishAndWait } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

test('the reader page shows dates in the reader’s time zone and says what Slip is', async ({ browser, baseURL }) => {
  expectation(
    'A reader sees the publish date in their own time zone, so readers 25 hours apart see different days. ' +
      'The page has a small link to write a note of their own.',
  );
  const owner = await browser.newContext();
  const east = await browser.newContext({ timezoneId: 'Pacific/Kiritimati' });
  const west = await browser.newContext({ timezoneId: 'Pacific/Pago_Pago' });
  try {
    const { page } = await signIn(owner, 'reader-page');
    const text = `Station notes slipmark-${randomBytes(9).toString('base64url')}`;
    recordSensitive('note', text);
    const slug = `station-${randomBytes(4).toString('hex')}`;
    await openComposer(page);
    await noteBox(page).fill(text);
    await enterSlug(page, slug);
    await chooseAccess(page, 'public');
    const reply = await publishAndWait(page);
    if (!isPublished(reply.body)) throw new Error('The publish reply carried no share.');
    recordSensitive('share link', reply.body.url);

    const shown: string[] = [];
    for (const context of [east, west]) {
      const reader = await context.newPage();
      await reader.goto(`${baseURL ?? ''}/share/${slug}`);
      const time = reader.locator('time');
      const expected = await time.evaluate((el) =>
        new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(el.getAttribute('datetime') ?? '')),
      );
      await expect(time, 'the date uses the reader’s time zone').toHaveText(expected);
      shown.push(expected);
      const own = reader.getByRole('link', { name: 'Write your own note', exact: true });
      await expect(own, 'the page offers a note of their own').toHaveAttribute('href', '/');
    }
    observe(`Readers 25 hours apart saw different days: ${shown[0] !== shown[1]}`);
    expect(shown[0] !== shown[1], 'readers 25 hours apart see different days').toBe(true);
  } finally {
    await owner.close();
    await east.close();
    await west.close();
  }
});
