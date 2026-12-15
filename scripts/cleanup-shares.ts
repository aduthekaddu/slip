import { detach, cleanObjects } from './cleanup-objects.ts';
import postgres from 'postgres';
import { logFailure } from '../src/lib/server/log.ts';

async function cleanup() {
  const { DATABASE_URL, SLIP_PUBLISH_WINDOW_SECONDS = '600' } = process.env;
  const seconds = Number(SLIP_PUBLISH_WINDOW_SECONDS);
  if (!DATABASE_URL || !Number.isSafeInteger(seconds) || seconds < 1) throw Error('Missing configuration');
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await sql`delete from slip.link_grants where expires_at<=slip.policy_now()`;
    await sql`delete from slip.unlock_attempts where tried_at<=slip.policy_now()-interval '10 minutes'`;
    let count = 0;
    while (
      await sql.begin(async (tx) => {
        const [row] = await tx`select id from slip.shares where deleted_at is not null
        order by deleted_at limit 1 for update skip locked`;
        if (!row) return false;
        await detach(tx, row.id);
        await tx`delete from slip.invitations where share_id=${row.id}`;
        await tx`delete from slip.publish_receipts where share_id=${row.id}`;
        await tx`delete from slip.links where share_id=${row.id}`;
        await tx`delete from slip.versions where share_id=${row.id}`;
        await tx`delete from slip.shares where id=${row.id} and deleted_at is not null`;
        return true;
      })
    )
      count++;
    await cleanObjects(sql);
    const events = await sql`delete from slip.publish_events e using slip.writers w
      where w.id=e.owner_id and e.created_at <= statement_timestamp() -
        make_interval(secs=>case when w.account_id is null then greatest(600,${seconds}::int) else ${seconds}::int end)`;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('slip.guest_requests'), 0)`;
      await tx`delete from slip.guest_requests where tried_at <= statement_timestamp() - interval '10 minutes'`;
      await tx`delete from slip.writers w where account_id is null
        and not exists(select from slip.guest_requests where owner_id=w.id)
        and not exists(select from slip.shares where owner_id=w.id)
        and not exists(select from slip.publish_receipts where owner_id=w.id)
        and not exists(select from slip.publish_events where owner_id=w.id)
        and not exists(select from slip.upload_attempts where owner_id=w.id)
        and not exists(select from slip.staged_uploads where owner_id=w.id)`;
    });
    console.log('Removed %d shares and %d expired publish events', count, events.count);
  } finally {
    await sql.end();
  }
}

cleanup().catch((error) => {
  logFailure('cleanup', error);
  process.exitCode = 1;
});
