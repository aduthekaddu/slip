import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { enterSlug, isPublished, noteBox, openComposer, publishAndWait } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

test('a published note says how to change it', async ({ browser }) => {
  expectation(
    'After publishing, the editor says the text is published and points to Edit. Typing changes nothing and ' +
      'brings that line forward. The edit page names the note it edits and offers Cancel back to the note.',
  );
  const context = await browser.newContext();
  try {
    const { page } = await signIn(context, 'published-state');
    const text = `Ferry times slipmark-${randomBytes(9).toString('base64url')}`;
    recordSensitive('note', text);
    const slug = `ferry-${randomBytes(4).toString('hex')}`;
    await openComposer(page);
    await noteBox(page).fill(text);
    await enterSlug(page, slug);
    const reply = await publishAndWait(page);
    if (!isPublished(reply.body)) throw new Error('The publish reply carried no share.');
    recordSensitive('share link', reply.body.url);

    const hint = page.locator('#published-hint');
    await expect(hint, 'the editor says the text is published').toContainText(/published/i);
    await expect(hint, 'the line points to Edit').toContainText(/Edit/);
    await noteBox(page).focus();
    await page.keyboard.type('x');
    expect(await noteBox(page).inputValue() === text, 'typing does not change the published text').toBe(true);
    await expect(hint, 'typing brings the line forward').toHaveAttribute('data-nudge', /.+/);
    observe('Typing on the published text showed the hint and left the text alone: true');

    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/share/${slug}/edit$`));
    const bar = page.locator('#editing');
    await expect(bar, 'the edit page names the note').toContainText(`/share/${slug}`);
    await expect(bar, 'the edit page names the version').toContainText(/version 1/i);
    const cancel = bar.getByRole('link', { name: 'Cancel', exact: true });
    await expect(cancel, 'Cancel goes back to the note').toHaveAttribute('href', `/share/${slug}`);
    await cancel.click();
    await expect(page).toHaveURL(new RegExp(`/share/${slug}$`));
    observe('The edit page showed what it edits and Cancel returned to the note: true');
  } finally {
    await context.close();
  }
});
