import { expect, test } from '@playwright/test';
import {
  noteBox, noteError, openComposer, openLinkSettings, publishButton, slugBox, slugHint, waitForSaved,
} from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

test('fields explain themselves while you type', async ({ browser }) => {
  expectation(
    'A short URL that cannot work is flagged while typing, with a one-tap fix and the final address. A long ' +
      'note shows how many characters are left before Publish. A Publish with nothing written explains why ' +
      'without moving the editor. On a phone the short URL field and its message stay inside the column.',
  );
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    await openComposer(page);
    const before = await noteBox(page).boundingBox();
    await publishButton(page).click();
    await expect(noteError(page), 'an empty Publish explains itself').not.toBeEmpty();
    const after = await noteBox(page).boundingBox();
    observe(`An empty Publish moved the editor by ${Math.round((after?.y ?? 0) - (before?.y ?? 0))}px`);
    expect(after, 'the empty-note message does not move or resize the editor').toEqual(before);

    await openLinkSettings(page);
    await slugBox(page).pressSequentially('Flat WiFi!');
    await expect(slugHint(page), 'the short URL problem shows before Publish').toHaveAttribute('data-tone', 'error');
    const fix = page.getByRole('button', { name: 'Use flat-wifi', exact: true });
    await expect(fix, 'the hint offers a cleaned-up short URL').toBeVisible();
    const column = await page.locator('#link-settings').boundingBox();
    for (const id of ['#slug', '#slug-hint']) {
      const box = await page.locator(id).boundingBox();
      const inside = !!box && !!column && box.x + box.width <= column.x + column.width + 0.5;
      observe(`${id} stays inside the settings column: ${inside}`);
      expect(inside, `${id} stays inside the settings column`).toBe(true);
    }
    await fix.click();
    await expect(slugBox(page)).toHaveValue('flat-wifi');
    await expect(slugHint(page), 'the fixed short URL shows its address').toContainText('/share/flat-wifi');
    await expect(slugHint(page)).not.toHaveAttribute('data-tone', 'error');
    observe('A bad short URL was flagged while typing and fixed with one tap: true');

    await slugBox(page).fill('Trip');
    await expect(slugHint(page), 'capitals show the final address').toContainText('/share/trip');
    await expect(slugHint(page)).not.toHaveAttribute('data-tone', 'error');

    const count = page.locator('#count');
    const long = 'a'.repeat(95_000);
    recordSensitive('note', long);
    await noteBox(page).fill(long);
    await expect(count, 'a long note shows what is left').toContainText('5,000 characters left');
    await noteBox(page).fill(`${long}${'b'.repeat(5_001)}`);
    await expect(count, 'an over-long note shows how far over it is').toContainText('1 character over');
    await expect(count).toHaveAttribute('data-tone', 'error');
    await noteBox(page).fill('Short again');
    await expect(count, 'a short note hides the counter').toBeHidden();
    await waitForSaved(page);
    observe('The character counter appeared near the limit and went away for a short note: true');
  } finally {
    await context.close();
  }
});
