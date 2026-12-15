import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { PublishedShare } from '../../src/lib/rules.ts';
import {
  alertLine,
  apiPublish,
  chooseAccess,
  enterSlug,
  failureCode,
  isPublished,
  noteBox,
  openComposer,
  publishAndWait,
  publishButton,
} from '../support/composer.ts';
import { sharesOf, versionCount } from '../support/db.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';

type Reply = { status: number; body: PublishedShare | { code: string } };

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

function keepUrl(share: PublishedShare): void {
  recordSensitive('share link', share.url);
  const path = new URL(share.url).pathname;
  if (path.startsWith('/l/')) recordSensitive('share link', path.slice('/l/'.length));
}

// Lets the publish reach the server, keeps its reply in test memory, and drops it before the
// browser can see it, the way a connection lost after the commit would.
async function dropNextReply(page: Page): Promise<() => PublishedShare> {
  let captured: PublishedShare | null = null;
  await page.route('**/api/publish', async (route) => {
    const response = await route.fetch();
    captured = (await response.json()) as PublishedShare;
    keepUrl(captured);
    await route.abort();
  });
  return () => {
    if (!captured) throw new Error('No publish reply was captured.');
    return captured;
  };
}

test('lost-response-and-double-submit', async ({ browser, baseURL }) => {
  expectation(
    'A publish whose reply never reaches the browser commits once. The retry returns the same share, version, ' +
      'and active URL, for a first publish and for an edit whose base version is now stale. Two identical ' +
      'requests create one version, and the same request ID with different text is refused and adds none.',
  );
  const origin = baseURL ?? '';

  const context = await browser.newContext();
  try {
    const owner = await signIn(context, 'lost-response');
    const page = owner.page;

    // ---------- A first publish whose reply is lost ----------
    const slug = `lost-${randomBytes(4).toString('hex')}`;
    const note = marked('Lost reply');
    const captureCreate = await dropNextReply(page);
    await openComposer(page);
    await noteBox(page).fill(note);
    await enterSlug(page, slug);
    await chooseAccess(page, 'link');
    await publishButton(page).click();
    await expect(alertLine(page), 'the editor reports the unreachable server').not.toBeEmpty();
    await page.unroute('**/api/publish');
    const lost = captureCreate();
    observe(`The dropped first publish committed version ${lost.version}`);

    await page.reload();
    await expect(noteBox(page), 'the draft survives the lost reply').toHaveValue(note);
    const retry = await publishAndWait(page);
    observe(`The retry answered ${retry.status}`);
    expect(retry.status, 'the retry succeeds').toBe(200);
    if (!isPublished(retry.body)) throw new Error('The retry carried no share.');
    keepUrl(retry.body);
    observe(`The retry was marked as a replay: ${retry.body.replayed}`);
    observe(`The retry returned the same share: ${retry.body.shareId === lost.shareId}`);
    observe(`The retry returned the same version: ${retry.body.version === lost.version}`);
    observe(`The retry returned the same URL: ${retry.body.url === lost.url}`);
    expect(retry.body.replayed, 'the retry replays the first result').toBe(true);
    expect(retry.body.shareId, 'the retry returns the original share').toBe(lost.shareId);
    expect(retry.body.version, 'the retry returns the original version').toBe(lost.version);
    expect(retry.body.url, 'the retry returns the original active URL').toBe(lost.url);

    const shares = await sharesOf(owner.email);
    observe(`Shares after the lost reply and its retry: ${shares.length}, versions: ${shares[0]?.versions ?? 0}`);
    expect(shares.length, 'the lost reply and its retry make one share').toBe(1);
    expect(shares[0]?.versions, 'the lost reply and its retry make one version').toBe(1);

    // ---------- An edit whose reply is lost and whose base is then stale ----------
    const edited = marked('Edited after the lost reply');
    const captureEdit = await dropNextReply(page);
    await openComposer(page, `${origin}/share/${slug}/edit`);
    await noteBox(page).fill(edited);
    await publishButton(page).click();
    await expect(alertLine(page), 'the editor reports the unreachable server').not.toBeEmpty();
    await page.unroute('**/api/publish');
    const lostEdit = captureEdit();
    observe(`The dropped edit committed version ${lostEdit.version}`);
    expect(lostEdit.version, 'the dropped edit commits version 2').toBe(2);

    await page.reload();
    await expect(noteBox(page), 'the edit draft survives the lost reply').toHaveValue(edited);
    const retryEdit = await publishAndWait(page);
    observe(`The edit retry answered ${retryEdit.status}`);
    expect(retryEdit.status, 'the edit retry succeeds even though its base is stale').toBe(200);
    if (!isPublished(retryEdit.body)) throw new Error('The edit retry carried no share.');
    keepUrl(retryEdit.body);
    observe(`The edit retry was marked as a replay: ${retryEdit.body.replayed}`);
    observe(`The edit retry returned the same version: ${retryEdit.body.version === lostEdit.version}`);
    observe(`The edit retry returned the same URL: ${retryEdit.body.url === lostEdit.url}`);
    expect(retryEdit.body.replayed, 'the edit retry replays the first result').toBe(true);
    expect(retryEdit.body.version, 'the edit retry returns the committed version').toBe(lostEdit.version);
    expect(retryEdit.body.url, 'the edit retry returns the same active URL').toBe(lostEdit.url);
    const editedShare = shares[0];
    if (!editedShare) throw new Error('The share row is missing.');
    const afterEdit = await versionCount(editedShare.id);
    observe(`Versions after the lost edit and its retry: ${afterEdit}`);
    expect(afterEdit, 'the lost edit and its retry make one new version').toBe(2);

    // ---------- Two identical requests at once ----------
    const twinSlug = `twin-${randomBytes(4).toString('hex')}`;
    const twinBody = {
      kind: 'create',
      requestId: randomUUID(),
      source: marked('Sent twice'),
      slug: twinSlug,
      visibility: 'link',
    };
    const twins = (await page.evaluate(async (body) => {
      const send = async (): Promise<unknown> => {
        const response = await fetch('/api/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
      };
      return Promise.all([send(), send()]);
    }, twinBody)) as Reply[];
    for (const twin of twins) if (isPublished(twin.body)) keepUrl(twin.body);
    const accepted = twins.filter((twin) => twin.status === 200);
    const replays = twins.filter((twin) => isPublished(twin.body) && twin.body.replayed);
    observe(`Two identical requests: ${accepted.length} accepted, ${replays.length} marked as a replay`);
    expect(accepted.length, 'both identical requests are accepted').toBe(2);
    expect(replays.length, 'exactly one identical request is a replay').toBe(1);
    const twinShares = (await sharesOf(owner.email)).filter((share) => share.slug === twinSlug);
    observe(`Shares for the twice-sent request: ${twinShares.length}, versions: ${twinShares[0]?.versions ?? 0}`);
    expect(twinShares.length, 'the twice-sent request makes one share').toBe(1);
    expect(twinShares[0]?.versions, 'the twice-sent request makes one version').toBe(1);

    // ---------- The same request ID with different text ----------
    const changed = await apiPublish(page, origin, { ...twinBody, source: marked('Changed after the fact') });
    observe(`The reused request ID with different text answered ${changed.status} with code ${failureCode(changed.body)}`);
    expect(changed.status, 'a reused request ID with different text is refused').toBe(409);
    expect(failureCode(changed.body), 'the refusal names the reused request').toBe('request_reused');
    const twinShare = twinShares[0];
    if (!twinShare) throw new Error('The twice-sent share is missing.');
    const afterChange = await versionCount(twinShare.id);
    observe(`Versions after the refused payload change: ${afterChange}`);
    expect(afterChange, 'the refused payload change adds no version').toBe(1);

    // ---------- Double-clicking Publish ----------
    const doubleSlug = `double-${randomBytes(4).toString('hex')}`;
    await openComposer(page);
    await noteBox(page).fill(marked('Double submit'));
    await enterSlug(page, doubleSlug);
    let sent = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/publish') sent += 1;
    });
    // The result replaces Publish immediately. Deliver both clicks as a
    // single browser gesture before waiting for the result.
    await publishButton(page).dblclick();
    await expect(page.locator('#ticket'), 'the double-clicked publish finishes').toHaveAttribute(
      'data-mode',
      'published',
    );
    const doubled = (await sharesOf(owner.email)).filter((share) => share.slug === doubleSlug);
    observe(`Double-clicking Publish sent ${sent} requests and made ${doubled.length} share`);
    observe(`Versions after the double click: ${doubled[0]?.versions ?? 0}`);
    expect(sent, 'a double click sends only one publish request').toBe(1);
    expect(doubled.length, 'double-clicking Publish makes one share').toBe(1);
    expect(doubled[0]?.versions, 'double-clicking Publish makes one version').toBe(1);
  } finally {
    await context.close();
  }
});
