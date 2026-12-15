import { control, paused } from '../support/worker.ts';
import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { fixture, upload } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { post } from '../support/shares.ts';
import { withDatabase } from '../support/db.ts';
import { cleanup } from '../support/worker.ts';
import { randomUUID } from 'node:crypto';
test('age a stage before commit, then commit ahead of cleanup', async ({ context }) => {
  expectation(
    'Cleanup wins the first stage. Reupload and commit win the second, and its object survives cleanup.',
  );
  const { page } = await signIn(context, 'stage');
  const file = await fixture();
  const data = await upload(page, file);
  const { requestId, fileId, digest } = data;
  const slug = randomUUID();
  const body = {
    kind: 'create',
    requestId,
    source: '![](slip:1)',
    format: 'plain',
    slug,
    visibility: 'public',
    images: [{ slot: 1, fileId, digest, alt: '' }],
  };
  await withDatabase(
    (sql) =>
      sql`update slip.staged_uploads set lease_until=slip.policy_now()-interval '1 hour' where request_id=${requestId}`,
  );
  await cleanup();
  expect((await post(page, body, 'publish', 409)).code).toBe('upload_required');
  expect((await withDatabase((sql) => sql`select 1 from slip.slug_reservations where slug=${slug}`)).length).toBe(
    0,
  );
  await upload(page, file, data);
  const { url } = await post(page, body);
  await cleanup();
  await page.goto(url + '?read');
  const src = await page.locator('#reader-note img').getAttribute('src');
  expect((await (await page.request.get(src!)).body()).equals(file.buffer)).toBe(true);
  observe('Aged key removed with zero slug claims. Restaged exact intent survived the next sweep.');
});

test('an abandoned writer cannot promote after lease loss, a lost Storage reply reconciles', async ({
  context,
}) => {
  expectation(
    'A late upload stays unavailable after its claim was swept. Losing the reply after storage still yields one verified object.',
  );
  const { page } = await signIn(context, 'lease');
  const file = await fixture();
  const requestId = randomUUID();
  await control('upload-request');
  const result = upload(page, file, { requestId }, 503);
  try {
    await paused();
    const state = () =>
      withDatabase((sql) => sql`select state from slip.staged_uploads where request_id=${requestId}`);
    expect((await state())[0]?.state).toBe('writing');
    await cleanup();
    expect((await state()).length).toBe(1);
    await withDatabase(
      (sql) =>
        sql`update slip.staged_uploads set lease_until=slip.policy_now()-interval '1 second' where request_id=${requestId}`,
    );
    await cleanup();
    expect((await state()).length).toBe(0);
  } finally {
    await control('release');
    await result;
  }
  await cleanup();
  await control('upload-drop');
  const recovered = await upload(page, file);
  const rows = await withDatabase(
    (sql) =>
      sql`select state from slip.staged_uploads s join storage.objects o on o.name=s.object_key where request_id=${recovered.requestId}`,
  );
  expect(rows.length === 1 && rows[0].state === 'ready').toBe(true);
  observe(
    'Observed live writing state and no cleanup before expiry. Late completion returned 503, then one ready object survived a dropped Storage reply.',
  );
});
