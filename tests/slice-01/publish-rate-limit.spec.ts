import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  alertLine,
  enterSlug,
  failureCode,
  noteBox,
  openComposer,
  openLinkSettings,
  publishAndWait,
  slugBox,
  waitForSaved,
} from '../support/composer.ts';
import { sharesOf } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('publish-rate-limit', async ({ browser }) => {
  expectation(
    'With the low publish limit the runner configures, an owner publishes up to the limit. The next publish ' +
      'is refused, creates no version, and leaves the draft in the editor for a retry.',
  );

  const context = await browser.newContext();
  try {
    const owner = await signIn(context, 'publish-rate-limit');
    const page = owner.page;
    const limit = runner.publishLimit;
    const run = randomBytes(3).toString('hex');

    for (let number = 1; number <= limit; number += 1) {
      await openComposer(page);
      await noteBox(page).fill(marked(`Note ${number}`));
      await enterSlug(page, `limit-${run}-${number}`);
      const reply = await publishAndWait(page);
      expect(reply.status, `publish ${number} of ${limit} is accepted`).toBe(200);
    }
    const allowed = await sharesOf(owner.email);
    observe(`Publishes accepted up to the limit: ${allowed.length} of ${limit}`);
    expect(allowed.length, 'every publish up to the limit is accepted').toBe(limit);

    const overflowSlug = `limit-${run}-over`;
    const overflow = marked('One publish too many');
    await openComposer(page);
    await noteBox(page).fill(overflow);
    await enterSlug(page, overflowSlug);
    const refused = await publishAndWait(page);
    observe(`The publish past the limit answered ${refused.status} with code ${failureCode(refused.body)}`);
    expect(refused.status, 'the publish past the limit is refused').toBe(429);
    expect(failureCode(refused.body), 'the refusal names the limit').toBe('rate_limited');

    await expect(alertLine(page), 'the editor explains the refusal').not.toBeEmpty();
    await expect(noteBox(page), 'the refused publish keeps its draft').toHaveValue(overflow);
    await waitForSaved(page);
    await page.reload();
    await expect(noteBox(page), 'the refused draft survives a refresh').toHaveValue(overflow);
    await openLinkSettings(page);
    await expect(slugBox(page), 'the refused slug survives a refresh').toHaveValue(overflowSlug);
    observe('The refused publish left its draft in the editor, through a refresh: true');

    const after = await sharesOf(owner.email);
    observe(`Shares after the refused publish: ${after.length}`);
    expect(after.length, 'the refused publish creates no share').toBe(limit);
    expect(
      after.some((share) => share.slug === overflowSlug),
      'the refused publish claims no slug',
    ).toBe(false);
  } finally {
    await context.close();
  }
});
