import { expect, test } from '@playwright/test';
import { accountId, withDatabase } from '../support/db.ts';
import { expectation, observe } from '../support/report.ts';
import { paddedPng, upload } from '../support/screens.ts';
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
