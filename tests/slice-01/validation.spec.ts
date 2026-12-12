import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  apiPublish,
  enterSlug,
  failureCode,
  isPublished,
  noteBox,
  noteError,
  openComposer,
  publishAndWait,
  publishButton,
  slugBox,
  slugHint,
  waitForSaved,
} from '../support/composer.ts';
import { sharesOf } from '../support/db.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

const noteLimit = 100_000;
// Two UTF-16 code units, so it straddles the limit when the note is one unit too long.
const pair = '😀';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

// A note of exactly `units` UTF-16 code units that ends with the two-unit character.
function noteOfUnits(marker: string, units: number): string {
  return marker + 'x'.repeat(units - marker.length - pair.length) + pair;
}

test('validation', async ({ browser, baseURL }) => {
  expectation(
    'Blank, whitespace-only, and over-long notes and malformed slugs give a field error, keep the input ' +
      'through a refresh, and create no version. A note of 100,000 UTF-16 code units publishes and one of ' +
      '100,001 does not. Slugs of 1 and 64 characters publish, uppercase normalizes to lowercase, and the ' +
      'server applies the same limits as the editor.',
  );
  const origin = baseURL ?? '';

  const notes = await browser.newContext();
  const slugs = await browser.newContext();
  try {
    // ---------- Note rules ----------
    const author = await signIn(notes, 'validation-notes');
    const page = author.page;
    await openComposer(page);

    await noteBox(page).fill('');
    await publishButton(page).click();
    await expect(noteError(page), 'a blank note gives a field error').not.toBeEmpty();
    observe('Blank note gave a field error: true');

    const blankSpace = '   \n\t  ';
    await noteBox(page).fill(blankSpace);
    await publishButton(page).click();
    await expect(noteError(page), 'a whitespace-only note gives a field error').not.toBeEmpty();
    await waitForSaved(page);
    await page.reload();
    await expect(noteBox(page), 'the whitespace-only text survives refresh').toHaveValue(blankSpace);
    await expect(noteError(page), 'the note error survives refresh').not.toBeEmpty();
    observe('Whitespace-only note kept its text and its field error through a refresh: true');
    expect((await sharesOf(author.email)).length, 'no share exists yet').toBe(0);
    observe('Shares after the blank and whitespace-only attempts: 0');

    const overMarker = marked('Over the limit');
    const over = noteOfUnits(overMarker, noteLimit + 1);
    await noteBox(page).fill(over);
    await publishButton(page).click();
    await expect(noteError(page), 'an over-long note gives a field error').not.toBeEmpty();
    await waitForSaved(page);
    await page.reload();
    const keptLength = (await noteBox(page).inputValue()).length;
    observe(`Over-long note survived refresh at ${keptLength} UTF-16 code units: ${keptLength === noteLimit + 1}`);
    expect(keptLength, 'the over-long note survives refresh').toBe(noteLimit + 1);
    await expect(noteError(page), 'the note error survives refresh').not.toBeEmpty();
    expect((await sharesOf(author.email)).length, 'the over-long note creates no share').toBe(0);

    // The server must refuse the same note, not just the editor.
    const refused = await apiPublish(page, origin, {
      kind: 'create',
      requestId: randomUUID(),
      source: over,
      slug: '',
      visibility: 'link',
    });
    observe(`Server answered a 100,001 unit note with ${refused.status} and code ${failureCode(refused.body)}`);
    expect(refused.status, 'the server refuses an over-long note').toBe(422);
    const blankRefused = await apiPublish(page, origin, {
      kind: 'create',
      requestId: randomUUID(),
      source: '   ',
      slug: '',
      visibility: 'link',
    });
    observe(`Server answered a whitespace-only note with ${blankRefused.status}`);
    expect(blankRefused.status, 'the server refuses a whitespace-only note').toBe(422);
    expect((await sharesOf(author.email)).length, 'the refused requests create no share').toBe(0);

    const atMarker = marked('At the limit');
    const atLimit = noteOfUnits(atMarker, noteLimit);
    await noteBox(page).fill(atLimit);
    const published = await publishAndWait(page);
    observe(`A 100,000 unit note published with status ${published.status}`);
    expect(published.status, 'a note of exactly 100,000 UTF-16 code units publishes').toBe(200);
    const atLimitShares = await sharesOf(author.email);
    observe(`Shares after the 100,000 unit publish: ${atLimitShares.length}`);
    expect(atLimitShares.length, 'the valid note creates one share').toBe(1);
    expect(atLimitShares[0]?.versions, 'the valid note creates one version').toBe(1);

    // ---------- Slug rules ----------
    const owner = await signIn(slugs, 'validation-slugs');
    const slugPage = owner.page;
    const body = marked('Slug rules');

    const bad: [string, string][] = [
      [`${'a'.repeat(64)}b`, '65 characters'],
      ['bad slug!', 'an invalid character'],
      [`-${randomBytes(3).toString('hex')}`, 'a leading hyphen'],
      [`${randomBytes(3).toString('hex')}-`, 'a trailing hyphen'],
    ];
    for (const [value, what] of bad) {
      await openComposer(slugPage);
      await noteBox(slugPage).fill(body);
      await enterSlug(slugPage, value);
      await publishButton(slugPage).click();
      await expect(slugHint(slugPage), `a slug with ${what} gives a field error`).toHaveAttribute(
        'data-tone',
        'error',
      );
      await waitForSaved(slugPage);
      await slugPage.reload();
      await expect(slugBox(slugPage), `the slug with ${what} survives refresh`).toHaveValue(value);
      await expect(slugHint(slugPage), `the slug error with ${what} survives refresh`).toHaveAttribute(
        'data-tone',
        'error',
      );
      observe(`Slug with ${what}: field error shown and the input survived refresh: true`);
    }
    expect((await sharesOf(owner.email)).length, 'no invalid slug creates a share').toBe(0);
    observe('Shares after the four invalid slugs: 0');

    const short = randomBytes(4).toString('hex').slice(0, 1).replace(/[^a-z0-9]/, 'q');
    const long = `s${randomBytes(32).toString('hex')}`.slice(0, 64);
    const mixed = `Deploy-${randomBytes(4).toString('hex').toUpperCase()}`;
    const good: [string, string][] = [
      [short, 'one character'],
      [long, '64 characters'],
      [mixed, 'uppercase letters'],
    ];
    for (const [value, what] of good) {
      await openComposer(slugPage);
      await noteBox(slugPage).fill(body);
      await enterSlug(slugPage, value);
      const reply = await publishAndWait(slugPage);
      observe(`A slug of ${what} published with status ${reply.status}`);
      expect(reply.status, `a slug of ${what} publishes`).toBe(200);
      if (!isPublished(reply.body)) throw new Error('The publish reply carried no share.');
      expect(reply.body.slug, `a slug of ${what} is stored as typed, lowercased`).toBe(value.toLowerCase());
    }
    const slugShares = await sharesOf(owner.email);
    observe(`Shares after the three valid slugs: ${slugShares.length}`);
    expect(slugShares.length, 'each valid slug creates one share').toBe(3);
    const lowercase = slugShares.every((share) => share.slug === share.slug.toLowerCase());
    observe(`Every stored slug is lowercase: ${lowercase}`);
    expect(lowercase, 'stored slugs are lowercase').toBe(true);
  } finally {
    await notes.close();
    await slugs.close();
  }
});
