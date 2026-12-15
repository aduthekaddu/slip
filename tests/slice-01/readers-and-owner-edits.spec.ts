import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  apiPublish,
  chooseAccess,
  enterSlug,
  failureCode,
  isPublished,
  noteBox,
  openComposer,
  publishAndWait,
} from '../support/composer.ts';
import { sharesOf, versionCount } from '../support/db.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

test('readers-and-owner-edits', async ({ browser, baseURL }) => {
  expectation(
    'A public short path and an active link return the note in the first HTML response. The owner can open ' +
      'the link-only short path and reach an editor for it. A second account cannot. An anonymous link-only ' +
      'short path answers exactly like an unused one, with no note, no token, and no redirect. Every share ' +
      'response carries no-store, no-referrer, and noindex.',
  );
  const origin = baseURL ?? '';

  const ownerContext = await browser.newContext();
  const strangerContext = await browser.newContext();
  const readerContext = await browser.newContext();
  try {
    const owner = await signIn(ownerContext, 'readers-owner');
    const page = owner.page;

    const publicSlug = `open-${randomBytes(4).toString('hex')}`;
    const linkSlug = `quiet-${randomBytes(4).toString('hex')}`;
    const unusedSlug = `never-${randomBytes(4).toString('hex')}`;
    const publicNote = `${marked('Public plan')}\n${marked('Second line')}`;
    const linkNote = `${marked('Link-only plan')}\n${marked('Second line')}`;
    recordSensitive('note', publicNote);
    recordSensitive('note', linkNote);

    await openComposer(page);
    await noteBox(page).fill(publicNote);
    await enterSlug(page, publicSlug);
    await chooseAccess(page, 'public');
    const publicReply = await publishAndWait(page);
    expect(publicReply.status, 'the public note publishes').toBe(200);
    if (!isPublished(publicReply.body)) throw new Error('The public publish reply carried no share.');
    recordSensitive('share link', publicReply.body.url);

    await openComposer(page);
    await noteBox(page).fill(linkNote);
    await enterSlug(page, linkSlug);
    await chooseAccess(page, 'link');
    const linkReply = await publishAndWait(page);
    expect(linkReply.status, 'the link-only note publishes').toBe(200);
    if (!isPublished(linkReply.body)) throw new Error('The link-only publish reply carried no share.');
    const linkUrl = new URL(linkReply.body.url);
    const token = linkUrl.pathname.slice('/l/'.length);
    recordSensitive('share link', linkReply.body.url);
    recordSensitive('share link', token);
    const shares = await sharesOf(owner.email);
    const linkShare = shares.find((share) => share.slug === linkSlug);
    if (!linkShare) throw new Error('The link-only share is not in Postgres.');

    // ---------- Signed-out reads ----------
    const guest = readerContext.request;
    const openPublic = await guest.get(`${origin}/share/${publicSlug}`);
    const publicHtml = await openPublic.text();
    const headers = openPublic.headers();
    observe(`Signed-out GET of the public short path returned ${openPublic.status()}`);
    expect(openPublic.status(), 'the public short path opens for anyone').toBe(200);
    const publicLines = publicNote.split('\n').every((line) => publicHtml.includes(escapeHtml(line)));
    observe(`First HTML response of the public short path holds every line: ${publicLines}`);
    expect(publicLines, 'the first HTML response holds the note').toBe(true);
    for (const [name, value] of [
      ['cache-control', 'no-store'],
      ['referrer-policy', 'no-referrer'],
      ['x-robots-tag', 'noindex'],
    ]) {
      const held = (headers[name] ?? '').includes(value);
      observe(`Public share response ${name} holds ${value}: ${held}`);
      expect(held, `the share response sets ${name}`).toBe(true);
    }

    const openLink = await guest.get(linkUrl.href);
    const linkHtml = await openLink.text();
    observe(`Signed-out GET of the active link returned ${openLink.status()}`);
    expect(openLink.status(), 'the active link opens for anyone').toBe(200);
    const linkLines = linkNote.split('\n').every((line) => linkHtml.includes(escapeHtml(line)));
    observe(`First HTML response of the active link holds every line: ${linkLines}`);
    expect(linkLines, 'the first HTML response holds the note').toBe(true);

    const denied = await guest.get(`${origin}/share/${linkSlug}`, { maxRedirects: 0 });
    const deniedHtml = await denied.text();
    const missing = await guest.get(`${origin}/share/${unusedSlug}`, { maxRedirects: 0 });
    const missingHtml = await missing.text();
    observe(`Anonymous link-only short path returned ${denied.status()}, unused short path ${missing.status()}`);
    expect(denied.status(), 'a denied short path answers like a missing one').toBe(missing.status());
    expect(denied.status(), 'a denied short path is not found').toBe(404);
    const sameBody = deniedHtml.replaceAll(linkSlug, 'SLUG') === missingHtml.replaceAll(unusedSlug, 'SLUG');
    observe(`Denied and missing short paths return the same page: ${sameBody}`);
    expect(sameBody, 'both short paths return the same generic page').toBe(true);
    const leaked = linkNote.split('\n').some((line) => deniedHtml.includes(escapeHtml(line))) || deniedHtml.includes(token);
    observe(`Denied short path revealed the note or the token: ${leaked}`);
    expect(leaked, 'the denied short path reveals neither the note nor the token').toBe(false);
    observe(`Denied short path sent a Location header: ${denied.headers().location !== undefined}`);
    expect(denied.headers().location, 'the denied short path does not redirect').toBeUndefined();
    const deniedHeaders = denied.headers();
    expect(deniedHeaders['cache-control'], 'the 404 share response is not stored').toContain('no-store');
    expect(deniedHeaders['referrer-policy'], 'the 404 share response sends no referrer').toContain('no-referrer');

    // ---------- The owner ----------
    await page.goto(`${origin}/share/${linkSlug}`);
    const ownerSees = (await page.locator('main').innerText()).includes(linkNote);
    observe(`Owner read the link-only short path: ${ownerSees}`);
    expect(ownerSees, 'the owner can open the link-only short path').toBe(true);
    const edit = page.getByRole('link', { name: 'Edit', exact: true });
    await expect(edit, 'the owner is offered an edit control').toBeVisible();
    await edit.click();
    await expect(noteBox(page), 'the editor opens with the published text').toHaveValue(linkNote);
    observe('Owner reached an editor holding the published text: true');

    // ---------- A second account ----------
    const stranger = await signIn(strangerContext, 'readers-stranger');
    const strangerPage = stranger.page;
    const strangerRead = await strangerContext.request.get(`${origin}/share/${linkSlug}`, { maxRedirects: 0 });
    observe(`Second account GET of the link-only short path returned ${strangerRead.status()}`);
    expect(strangerRead.status(), 'a second account cannot read the share').toBe(404);
    const strangerEdit = await strangerContext.request.get(`${origin}/share/${linkSlug}/edit`, { maxRedirects: 0 });
    observe(`Second account GET of the edit path returned ${strangerEdit.status()}`);
    expect(strangerEdit.status(), 'a second account cannot open the editor').toBe(404);

    const stolen = await apiPublish(strangerPage, origin, {
      kind: 'edit',
      requestId: randomUUID(),
      shareId: linkShare.id,
      base: 1,
      source: marked('Edited by a stranger'),
    });
    observe(`Second account edit returned ${stolen.status} and code ${failureCode(stolen.body)}`);
    expect(stolen.status, 'a second account cannot edit the share').toBe(404);
    const versions = await versionCount(linkShare.id);
    observe(`Versions stored for the link-only share: ${versions}`);
    expect(versions, 'the refused edit creates no version').toBe(1);
  } finally {
    await ownerContext.close();
    await strangerContext.close();
    await readerContext.close();
  }
});
