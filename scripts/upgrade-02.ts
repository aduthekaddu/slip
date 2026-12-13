// Offline step. Old app instances must be drained before applying the SQL migration.
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { claimKey, receiptKey, verifiedToken } from '../src/lib/server/crypto.ts';
import { logFailure } from '../src/lib/server/log.ts';

async function upgrade() {
  const { DATABASE_URL, SLIP_SECRET } = process.env;
  if (!DATABASE_URL || !SLIP_SECRET || SLIP_SECRET.length < 32) throw Error('Missing configuration');
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`lock table slip.upgrades in exclusive mode`;
      if ((await tx`select 1 from slip.upgrades where name='02'`).length) return;
      const invalid = await tx`
        select 1 from slip.shares s left join slip.links l on l.share_id=s.id
          left join slip.slug_reservations c on c.slug=s.slug
          where (s.visibility='link')<>(l.id is not null) or c.slug is null or l.retired_at is not null
        union all
        select 1 from slip.publish_receipts r join slip.shares s on r.share_id=s.id
          left join slip.links l on l.id=r.link_id
          where r.owner_id<>s.owner_id or r.destination<>s.visibility or l.share_id<>s.id
        union all
        select 1 from pg_constraint where connamespace='slip'::regnamespace and contype='f' and not convalidated
        limit 1`;
      if (invalid.length) throw Error('Inconsistent legacy data');
      const links = await tx`
        select s.owner_id,l.id,l.sealed_token,l.token_digest
        from slip.links l join slip.shares s on l.share_id=s.id`;
      const key = receiptKey(SLIP_SECRET);
      for (const link of links) verifiedToken(key, link.owner_id, link.id, link.sealed_token, link.token_digest);
      const rows = await tx`
        select s.owner_id,s.slug,r.request_id from slip.shares s
        left join slip.publish_receipts r on r.share_id=s.id and r.version=1`;
      for (const row of rows) {
        const claim = row.request_id ? claimKey(SLIP_SECRET, row.owner_id, row.request_id) : randomBytes(32);
        const result = await tx`update slip.slug_reservations set claim_key=${claim}
          where slug=${row.slug} and claim_key is null`;
        if (result.count !== 1) throw Error('Inconsistent claim');
      }
      await tx`alter table slip.slug_reservations alter column claim_key set not null`;
      await tx`alter table slip.links add constraint sealed_active check ((retired_at is null)=(sealed_token is not null))`;
      const events = await tx`insert into slip.publish_events(owner_id,created_at)
        select owner_id,created_at from slip.publish_receipts`;
      await tx`update slip.publish_receipts set sealed_token=null where sealed_token is not null`;
      await tx`insert into slip.upgrades(name) values ('02')`;
      console.log('Verified links %d, claims %d, events %d', links.length, rows.length, events.count);
    });
  } finally {
    await sql.end();
  }
}

upgrade().catch((error) => {
  logFailure('upgrade', error);
  process.exitCode = 1;
});
