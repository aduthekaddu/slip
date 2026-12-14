import { expect, test, type Page } from '@playwright/test';
import {
  accessRadio, alertLine, chooseAccess, noteBox, openComposer, openLinkSettings, publishButton, waitForSaved,
} from '../support/composer.ts';
import { runner } from '../support/env.ts';
import { privacy, secret } from '../support/shares.ts';
import { accountId, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { alt, hash, paddedPng, pick, publishImage, upload } from '../support/screens.ts';
import { signIn } from '../support/session.ts';

async function counts(owner: string) {
  return withDatabase(async (sql) => {
    const [row] = await sql`select
      (select count(*)::int from slip.upload_attempts where owner_id=${owner}) as attempts,
      (select count(*)::int from slip.staged_uploads where owner_id=${owner}) as staged,
      (select count(*)::int from storage.objects) as objects,
      (select count(*)::int from slip.versions v join slip.shares s on s.id=v.share_id
        where s.owner_id=${owner}) as versions`;
    return row;
  });
}

test('HTTPS refuses an oversized upload before it consumes an attempt', async ({ context }) => {
  expectation('Return 413 before Node handles the upload. Leave attempts, staging, objects and versions unchanged.');
  const { page, email } = await signIn(context, 'ingress');
  const owner = await accountId(email);
  const before = await counts(owner);
  try {
    await upload(page, await paddedPng(5_259_265), {}, 413);
  } finally {
    const after = await counts(owner);
    observe(`New upload attempts: ${after.attempts - before.attempts}.`);
    expect.soft(after).toEqual(before);
  }
  observe('HTTPS returned 413 with privacy headers, no redirect and no writes.');
});

test('recover a refused draft and read the full screenshot on its original pin', async ({ context, browser }) => {
  expectation('Retain both refused drafts. Retry 5 MiB once, then read the exact public pin after a text-only edit.');
  const { page, email } = await signIn(context, 'ingress-browser');
  const owner = await accountId(email);
  const before = await counts(owner);
  const prose = secret();
  const label = secret();
  const source = secret(prose + '![' + label + '](slip:1)');
  const uploadPath = '/api/shares/uploads';
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && [uploadPath, '/api/publish'].includes(path)) writes.push(path);
  });
  const error = page.locator('.attachment [role=alert]');
  const remove = page.getByRole('button', { name: 'Remove', exact: true });
  const checkDraft = async (tab: Page) => {
    await openComposer(tab);
    await expect(accessRadio(tab, 'public')).toBeChecked();
    expect((await noteBox(tab).inputValue()) === source).toBe(true);
    expect((await alt(tab).inputValue()) === label).toBe(true);
  };

  await openLinkSettings(page);
  await chooseAccess(page, 'public');
  await noteBox(page).fill(prose);
  await pick(page, paddedPng(5_242_881));
  await alt(page).fill(label);
  await waitForSaved(page);
  await publishButton(page).click();
  await expect(error).toBeVisible();
  await expect(error).toContainText('5 MiB');
  await expect(alertLine(page)).toContainText('screenshot');
  await checkDraft(page);
  await expect(error).toContainText('5 MiB');
  expect(writes).toEqual([]);
  observe('The editor kept the file one byte over the limit across reload without an upload or publish.');

  await remove.click();
  await noteBox(page).press('End');
  const png = await paddedPng(5_242_880);
  const digest = hash(png.buffer);
  await pick(page, Promise.resolve(png));
  await alt(page).fill(label);
  await waitForSaved(page);
  const uploaded = () => page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(uploadPath));
  await page.setExtraHTTPHeaders({ 'x-test-file-only': '1' });
  try {
    const [refused] = await Promise.all([uploaded(), publishButton(page).click()]);
    privacy(refused);
    expect(refused.status()).toBe(413);
    await expect(error).toBeVisible();
    await expect(error).toContainText('Retry Publish');
  } finally {
    await page.setExtraHTTPHeaders({});
  }
  expect(writes).toEqual([uploadPath]);
  expect(await counts(owner)).toEqual(before);
  await checkDraft(page);
  await page.locator('.attachment img').evaluate((image: HTMLImageElement) => image.decode());
  observe('The 5 MiB body cap returned 413. No attempt, stage, object or version. The saved preview decoded after reload.');

  // Hold the publish request while a second tab reads the saved draft.
  const other = await context.newPage();
  await page.route('**/api/publish', async route => {
    try {
      await checkDraft(other);
    } finally {
      await route.continue();
    }
  }, { times: 1 });
  const [response, share] = await Promise.all([uploaded(), publishImage(page)]);
  await expect(other.locator('.attachment img')).toBeVisible();
  await other.close();
  privacy(response);
  expect(response.status()).toBe(200);
  expect(response.request().headers()['content-type']).toContain('multipart/form-data');
  const bytes = Number(response.headers()['x-test-upload-bytes']);
  expect(bytes).toBeGreaterThan(png.buffer.length);
  expect(bytes).toBeLessThanOrEqual(5_259_264);
  expect(writes).toEqual([uploadPath, uploadPath, '/api/publish']);
  expect(share.version).toBe(1);
  expect(share.url === runner.baseUrl + '/share/' + share.slug).toBe(true);
  expect(await counts(owner)).toEqual({ ...before, attempts: before.attempts + 1, objects: before.objects + 1, versions: 1 });
  const stored = await withDatabase(sql => sql`
    select 1 from slip.screenshots i join storage.objects o on o.name=i.object_key
    join storage.buckets b on b.id=o.bucket_id
    where i.share_id=${share.shareId} and not b.public and i.digest=${digest}`);
  expect(stored.length).toBe(1);
  await openComposer(page);
  await expect(noteBox(page)).toHaveValue('');
  await expect(alt(page)).toHaveCount(0);
  observe(`The proxy measured ${bytes} multipart bytes. Upload and publish returned 200. One private object and one version. Draft cleared.`);

  const latest = secret();
  await openComposer(page, '/share/' + share.slug + '/edit');
  await remove.click();
  await noteBox(page).fill(latest);
  expect((await publishImage(page)).version).toBe(2);
  const guest = await browser.newPage({ javaScriptEnabled: false });
  const pin = share.url + '/v/1';
  for (const [url, version, text] of [[pin, '1', prose], [share.url, '2', latest]] as const) {
    const html = await guest.goto(url);
    if (!html) throw Error('Missing reader response');
    privacy(html);
    expect(html.status()).toBe(200);
    expect(html.request().redirectedFrom()).toBeNull();
    await expect(guest.locator('.reader')).toHaveAttribute('data-version', version);
    expect((await guest.locator('#reader-note').textContent()) === text).toBe(true);
    const image = guest.locator('#reader-note img');
    if (version === '2') {
      await expect(image).toHaveCount(0);
      continue;
    }
    expect((await image.getAttribute('alt')) === label).toBe(true);
    const src = await image.getAttribute('src');
    if (!src?.startsWith(new URL(pin).pathname + '/images/')) throw Error('Expected a pinned image');
    const raw = await guest.request.get(pin + '/raw', { maxRedirects: 0 });
    const screenshot = await guest.request.get(src, { maxRedirects: 0 });
    for (const read of [raw, screenshot]) {
      privacy(read);
      expect(read.status()).toBe(200);
    }
    expect((await raw.text()) === source).toBe(true);
    const file = await screenshot.body();
    expect(file.length).toBe(5_242_880);
    expect(hash(file) === digest).toBe(true);
  }
  observe('Signed out without scripts. Pin 1 matched text, alt, raw source, length and SHA-256. Latest showed only version 2 text.');
});
