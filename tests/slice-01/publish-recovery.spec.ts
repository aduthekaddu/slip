import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { PublishedShare, PublishRequestBody } from '../../src/lib/rules.ts';
import {
  alertLine, enterSlug, failureCode, isPublished, noteBox, openComposer, publishAndWait,
  publishButton, slugHint, waitForSaved,
} from '../support/composer.ts';
import { sharesOf } from '../support/db.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signInLink } from '../support/inbox.ts';
import { signIn } from '../support/session.ts';

function text(): string {
  const value = `First line\nslipmark-${randomUUID()}`;
  recordSensitive('note', value);
  return value;
}

async function create(page: Page): Promise<PublishedShare> {
  await openComposer(page);
  await noteBox(page).fill(text());
  const { body } = await publishAndWait(page);
  if (!isPublished(body)) throw new Error('Initial publish failed.');
  recordSensitive('share link', body.url);
  await expect(page.locator('#ticket')).toHaveAttribute('data-mode', 'published');
  return body;
}

test('a conflicting edit survives reload in tabs sharing IndexedDB', async ({ context }) => {
  expectation('One edit wins version 2. The other tab restores its exact unsent text after conflict and reload.');
  const { page, email } = await signIn(context, 'shared-edit');
  const share = await create(page);
  const edit = `/share/${share.slug}/edit`;
  const other = await context.newPage();
  await openComposer(page, edit);
  await page.getByRole('checkbox', { name: 'Autosave' }).uncheck();
  const unsent = text();
  await noteBox(page).fill(unsent);
  await waitForSaved(page);
  await page.reload();
  await waitForSaved(page);
  await expect(noteBox(page)).toHaveValue(unsent);
  observe('Ordinary edit draft restored before the race.');
  await openComposer(other, edit);

  // Persist the losing request first, but let the other tab reach the server first.
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route('**/api/publish', async (route) => {
    held.resolve();
    await release.promise;
    await route.continue();
  });
  const losing = publishAndWait(page);
  await held.promise;
  const winning = text();
  try {
    await noteBox(other).fill(winning);
    const result = await publishAndWait(other);
    expect(result.body).toMatchObject({ shareId: share.shareId, version: 2 });
    await expect(other.locator('#ticket')).toHaveAttribute('data-mode', 'published');
  } finally {
    release.resolve();
  }
  const refused = await losing;
  expect(refused.status).toBe(409);
  expect(failureCode(refused.body)).toBe('conflict');
  await expect(alertLine(page)).toContainText('Version 2');
  await expect(noteBox(page)).toHaveValue(unsent);
  await other.goto(share.url + '?read');
  await expect(other.getByText(winning, { exact: true })).toBeVisible();
  expect(await sharesOf(email)).toMatchObject([{ current_version: 2, versions: 2 }]);
  observe('Reader shows the winner at version 2. The other tab received 409 conflict and kept its text in memory.');
  await page.reload();
  await expect(noteBox(page), 'restore the losing edit after reload').toHaveValue(unsent);
  await expect(alertLine(page)).toContainText('Version 2');
  observe('The losing tab restored its exact unsent text and stale base warning.');
});

for (const mode of ['generated', 'chosen', 'edit', 'session-expired']) {
  test(`recover a lost ${mode} receipt after further typing`, async ({ context }) => {
    expectation('Retry the exact submitted request, recover the original receipt once and continue the newer draft.');
    const { page, email } = await signIn(context, `retry-${mode}`);
    if (mode === 'edit') {
      const initial = await create(page);
      await openComposer(page, `/share/${initial.slug}/edit`);
      await page.getByRole('checkbox', { name: 'Autosave' }).uncheck();
    } else {
      await openComposer(page);
      if (mode === 'chosen') await enterSlug(page, randomUUID());
    }
    const submitted = text();
    const later = text();
    await noteBox(page).fill(submitted);
    const requests: PublishRequestBody[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/publish') requests.push(request.postDataJSON());
    });
    const receipt = Promise.withResolvers<PublishedShare>();
    await page.route('**/api/publish', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (!response.ok() || !isPublished(body)) throw new Error('Expected a committed publish.');
      recordSensitive('share link', body.url);
      receipt.resolve(body);
      await route.abort();
    }, { times: 1 });
    await publishButton(page).click();
    await expect(alertLine(page)).toContainText('confirm publication');
    const lost = await receipt.promise;
    expect(lost.version).toBe(mode === 'edit' ? 2 : 1);
    await noteBox(page).fill(later);
    await waitForSaved(page);
    if (mode !== 'generated') {
      await page.reload();
      await waitForSaved(page);
      await expect(noteBox(page)).toHaveValue(later);
    }
    if (mode === 'session-expired') {
      // Remove only the disposable browser session. The open editor still
      // thinks it is signed in, so the real publish endpoint answers 401.
      await context.clearCookies();
      const denied = await publishAndWait(page);
      expect(denied.status).toBe(401);
      expect(failureCode(denied.body)).toBe('unauthenticated');
      expect(requests[1]).toEqual(requests[0]);
      expect(await sharesOf(email)).toMatchObject([{ id: lost.shareId, versions: 1 }]);
      await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
      // The disposable Auth service enforces a one-second email resend interval.
      await page.waitForTimeout(1000);
      await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
      await expect(page.getByText('Check your inbox').first()).toBeVisible();
      await page.goto(await signInLink(email, 1));
      for (const cookie of await context.cookies()) recordSensitive('cookie', cookie.value);
      await expect(page.locator('#ticket')).toHaveAttribute('data-signed-in', 'true');
      await page.reload();
      await waitForSaved(page);
      await expect(noteBox(page)).toHaveValue(later);
      observe('Original request received 401 with one committed version. Same owner signed in again and reloaded the newer text.');
    }
    const retry = await publishAndWait(page);
    if (isPublished(retry.body)) recordSensitive('share link', retry.body.url);
    const sameId = requests.at(-1)?.requestId === requests[0]?.requestId;
    const sameText = requests.at(-1)?.source === submitted;
    const shares = await sharesOf(email);
    observe(`Retry HTTP ${retry.status}, same ID: ${sameId}, original text: ${sameText}, shares: ${shares.length}.`);
    expect(requests).toHaveLength(mode === 'session-expired' ? 3 : 2);
    expect(sameId, 'retry uses the original request ID').toBe(true);
    expect(requests.at(-1), 'retry sends the entire original snapshot').toEqual(requests[0]);
    expect(retry.body).toEqual({ ...lost, replayed: true });
    expect(shares).toMatchObject([{ id: lost.shareId, versions: lost.version, current_version: lost.version }]);
    const reader = await context.newPage();
    await reader.goto(lost.url + '?read');
    await expect(reader.getByText(submitted, { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Continue draft' }).click();
    await waitForSaved(page);
    await expect(noteBox(page)).toHaveValue(later);
    if (mode === 'edit') {
      const next = await publishAndWait(page);
      expect(next.body).toMatchObject({ shareId: lost.shareId, version: 3, replayed: false });
      expect(requests[2]?.requestId).not.toBe(requests[0]?.requestId);
      await reader.reload();
      await expect(reader.getByText(later, { exact: true })).toBeVisible();
    }
    observe('Exact receipt replayed. Reader showed the submitted snapshot and Continue draft restored later typing.');
  });
}

test('a confirmed slug rejection allows a corrected submission', async ({ context }) => {
  expectation('A rejected request does not force a retry of the taken slug.');
  const { page } = await signIn(context, 'correct-slug');
  const taken = await create(page);
  await openComposer(page);
  await noteBox(page).fill(text());
  await enterSlug(page, taken.slug);
  expect(failureCode((await publishAndWait(page)).body)).toBe('slug_taken');
  await expect(slugHint(page)).toContainText('taken');
  await page.reload();
  await waitForSaved(page);
  const corrected = randomUUID();
  await enterSlug(page, corrected);
  const result = await publishAndWait(page);
  if (isPublished(result.body)) recordSensitive('share link', result.body.url);
  expect(result.body).toMatchObject({ slug: corrected, version: 1, replayed: false });
  observe('The corrected slug published version 1 after reload.');
});
