import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { slugCandidate, slugKey } from '../../src/lib/server/crypto.ts';
import {
  enterSlug,
  failureCode,
  isPublished,
  noteBox,
  openComposer,
  publishAndWait,
  slugBox,
  slugHint,
} from '../support/composer.ts';
import { accountId, claimSlug, rowCounts, sharesOf } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { underLock } from '../support/race.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('slug-claims', async ({ browser, baseURL }) => {
  expectation(
    'Visiting an unused short path writes nothing. When two signed-in owners publish the same custom slug at ' +
      'the same time, one creates version 1 and the other gets a slug error with its draft intact. A publish ' +
      'with a blank slug whose first generated candidate is already taken retries with the next one.',
  );
  const origin = baseURL ?? '';

  const visitor = await browser.newContext();
  const firstOwner = await browser.newContext();
  const secondOwner = await browser.newContext();
  const generator = await browser.newContext();
  try {
    // ---------- Visiting an unused short path ----------
    const unused = `unused-${randomBytes(4).toString('hex')}`;
    const before = await rowCounts();
    const visitorPage = await visitor.newPage();
    await visitorPage.goto(`${origin}/share/${unused}`);
    const direct = await visitor.request.get(`${origin}/share/${unused}`, { maxRedirects: 0 });
    const after = await rowCounts();
    const unchanged =
      after.shares === before.shares && after.versions === before.versions && after.links === before.links;
    observe(`Unused short path answered ${direct.status()} and left the row counts unchanged: ${unchanged}`);
    expect(after, 'visiting an unused short path writes nothing').toEqual(before);

    // ---------- Two owners, one slug ----------
    const first = await signIn(firstOwner, 'slug-claims-first');
    const second = await signIn(secondOwner, 'slug-claims-second');
    const contested = `race-${randomBytes(4).toString('hex')}`;
    const firstNote = marked('First owner');
    const secondNote = marked('Second owner');

    for (const [page, text] of [
      [first.page, firstNote],
      [second.page, secondNote],
    ] as const) {
      await openComposer(page);
      await noteBox(page).fill(text);
      await enterSlug(page, contested);
    }

    const replies = await underLock('lock table slip.shares in exclusive mode', 2, () => [
      publishAndWait(first.page),
      publishAndWait(second.page),
    ]);
    const winners = replies.filter((reply) => reply.status === 200);
    const losers = replies.filter((reply) => reply.status !== 200);
    observe(`Concurrent publishes to one slug: ${winners.length} created a share, ${losers.length} were refused`);
    expect(winners.length, 'exactly one publish claims the slug').toBe(1);
    expect(losers.length, 'the other publish is refused').toBe(1);
    const winner = winners[0];
    const loser = losers[0];
    if (!winner || !loser || !isPublished(winner.body)) throw new Error('The race produced no usable replies.');
    observe(`Winning publish stored version ${winner.body.version}`);
    expect(winner.body.version, 'the winning publish creates version 1').toBe(1);
    observe(`Refused publish answered ${loser.status} with code ${failureCode(loser.body)}`);
    expect(loser.status, 'the refused publish reports a conflict').toBe(409);
    expect(failureCode(loser.body), 'the refused publish names the taken slug').toBe('slug_taken');

    const loserPage = winner === replies[0] ? second.page : first.page;
    const loserNote = winner === replies[0] ? secondNote : firstNote;
    await expect(slugHint(loserPage), 'the refused publish shows an error beside the Short URL field').toHaveAttribute(
      'data-tone',
      'error',
    );
    await expect(noteBox(loserPage), 'the refused publish keeps its draft').toHaveValue(loserNote);
    await expect(slugBox(loserPage), 'the refused publish keeps its slug').toHaveValue(contested);
    observe('Refused publish kept its text and its slug, with the error beside the field: true');

    const claimed = [...(await sharesOf(first.email)), ...(await sharesOf(second.email))].filter(
      (share) => share.slug === contested,
    );
    observe(`Shares holding the contested slug: ${claimed.length}, versions: ${claimed[0]?.versions ?? 0}`);
    expect(claimed.length, 'one owner holds the contested slug').toBe(1);
    expect(claimed[0]?.versions, 'the claimed slug has one version').toBe(1);

    // ---------- A taken generated slug ----------
    const third = await signIn(generator, 'slug-claims-generated');
    const ownerId = await accountId(third.email);
    const key = slugKey(runner.slipSecret);
    let taken = '';
    let next = '';
    await third.page.route('**/api/publish', async (route) => {
      if (!taken) {
        const body = route.request().postDataJSON() as { requestId: string };
        taken = slugCandidate(key, ownerId, body.requestId, 0);
        next = slugCandidate(key, ownerId, body.requestId, 1);
        await claimSlug(ownerId, taken);
      }
      await route.continue();
    });

    await openComposer(third.page);
    await noteBox(third.page).fill(marked('Generated slug'));
    await enterSlug(third.page, '');
    const generated = await publishAndWait(third.page);
    observe(`Publish with a blank slug and a taken first candidate returned ${generated.status}`);
    expect(generated.status, 'a taken generated slug retries').toBe(200);
    if (!isPublished(generated.body)) throw new Error('The generated-slug reply carried no share.');
    observe(`Published slug was the first generated candidate: ${generated.body.slug === taken}`);
    observe(`Published slug was the second generated candidate: ${generated.body.slug === next}`);
    expect(generated.body.slug, 'the publish retries with the next candidate').toBe(next);
    expect(generated.body.version, 'the retried slug still creates version 1').toBe(1);
  } finally {
    await visitor.close();
    await firstOwner.close();
    await secondOwner.close();
    await generator.close();
  }
});
