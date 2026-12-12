import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  alertLine,
  failureCode,
  isPublished,
  noteBox,
  openComposer,
  publishAndWait,
  slugBox,
  waitForSaved,
} from '../support/composer.ts';
import { sharesOf, versionCount } from '../support/db.ts';
import { underLock } from '../support/race.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { cloneSession, signIn } from '../support/session.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('concurrent-edits-and-drafts', async ({ browser, baseURL }) => {
  expectation(
    'Two tabs that edit the same base version at once produce one new version and one conflict, and the ' +
      'conflicting tab keeps its draft. Acknowledging a publish clears only the snapshot that succeeded, so ' +
      'text typed while the publish was in flight survives a refresh.',
  );
  const origin = baseURL ?? '';

  const firstTab = await browser.newContext();
  const secondTab = await browser.newContext();
  const typist = await browser.newContext();
  try {
    // ---------- Two tabs, one base version ----------
    const owner = await signIn(firstTab, 'concurrent-edits');
    const slug = `edits-${randomBytes(4).toString('hex')}`;
    await openComposer(owner.page);
    await noteBox(owner.page).fill(marked('First version'));
    await slugBox(owner.page).fill(slug);
    const first = await publishAndWait(owner.page);
    expect(first.status, 'the first version publishes').toBe(200);
    if (!isPublished(first.body)) throw new Error('The first publish carried no share.');
    recordSensitive('share link', first.body.url);
    const shareId = first.body.shareId;

    await cloneSession(firstTab, secondTab);
    const otherPage = await secondTab.newPage();
    const editOne = marked('Edit from the first tab');
    const editTwo = marked('Edit from the second tab');
    await openComposer(owner.page, `${origin}/share/${slug}/edit`);
    await openComposer(otherPage, `${origin}/share/${slug}/edit`);
    await noteBox(owner.page).fill(editOne);
    await noteBox(otherPage).fill(editTwo);

    const replies = await underLock('lock table slip.shares in exclusive mode', 2, () => [
      publishAndWait(owner.page),
      publishAndWait(otherPage),
    ]);
    const accepted = replies.filter((reply) => reply.status === 200);
    const refused = replies.filter((reply) => reply.status !== 200);
    observe(`Concurrent edits of one base version: ${accepted.length} accepted, ${refused.length} refused`);
    expect(accepted.length, 'exactly one edit advances the version').toBe(1);
    expect(refused.length, 'the other edit is refused').toBe(1);
    const winner = accepted[0];
    const loser = refused[0];
    if (!winner || !loser || !isPublished(winner.body)) throw new Error('The race produced no usable replies.');
    observe(`The accepted edit stored version ${winner.body.version}`);
    expect(winner.body.version, 'the accepted edit stores version 2').toBe(2);
    observe(`The refused edit answered ${loser.status} with code ${failureCode(loser.body)}`);
    expect(loser.status, 'the refused edit reports a conflict').toBe(409);
    expect(failureCode(loser.body), 'the refused edit names the conflict').toBe('conflict');

    const loserPage = winner === replies[0] ? otherPage : owner.page;
    const loserText = winner === replies[0] ? editTwo : editOne;
    await expect(alertLine(loserPage), 'the conflicting tab explains itself').not.toBeEmpty();
    await expect(noteBox(loserPage), 'the conflicting tab keeps its draft').toHaveValue(loserText);
    await loserPage.reload();
    await expect(noteBox(loserPage), 'the conflicting draft survives a refresh').toHaveValue(loserText);
    observe('The conflicting tab kept its draft through a refresh: true');

    const versions = await versionCount(shareId);
    observe(`Versions after the concurrent edits: ${versions}`);
    expect(versions, 'the concurrent edits add exactly one version').toBe(2);

    // ---------- Typing while the publish is in flight ----------
    const writer = await signIn(typist, 'concurrent-drafts');
    const page = writer.page;
    const published = marked('Sent to the server');
    const later = marked('Typed while the publish was in flight');
    const draftSlug = `inflight-${randomBytes(4).toString('hex')}`;

    let release = (): void => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route('**/api/publish', async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      await held;
      await route.fulfill({ status: response.status(), contentType: 'application/json', body });
    });

    await openComposer(page);
    await noteBox(page).fill(published);
    await slugBox(page).fill(draftSlug);
    const waiting = publishAndWait(page);
    await expect.poll(async () => (await sharesOf(writer.email)).length, { timeout: 20_000 }).toBe(1);
    observe('The server committed the publish while its reply was held: true');

    await noteBox(page).fill(later);
    await waitForSaved(page);
    release();
    const reply = await waiting;
    expect(reply.status, 'the held publish succeeds').toBe(200);
    await expect(page.locator('#ticket'), 'the editor shows the published ticket').toHaveAttribute(
      'data-mode',
      'published',
    );
    await page.unroute('**/api/publish');

    await openComposer(page);
    await expect(noteBox(page), 'the text typed during the publish survives a refresh').toHaveValue(later);
    observe('Text typed while the publish was in flight survived a refresh: true');
    await openComposer(page, `${origin}/share/${draftSlug}/edit`);
    await expect(noteBox(page), 'the published snapshot belongs to the share').toHaveValue(published);
    observe('The share editor holds the snapshot that was published: true');
  } finally {
    await firstTab.close();
    await secondTab.close();
    await typist.close();
  }
});
