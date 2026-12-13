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
  await page.goto(url);
  const src = await page.locator('#reader-note img').getAttribute('src');
  expect((await (await page.request.get(src!)).body()).equals(file.buffer)).toBe(true);
  observe('Aged key removed with zero slug claims. Restaged exact intent survived the next sweep.');
});
