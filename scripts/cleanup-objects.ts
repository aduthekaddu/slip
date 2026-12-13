import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { storage, bucket } from './bucket.ts';

export async function detach(tx: TransactionSql, id: string) {
  await tx`insert into slip.object_deletions(object_key)
   select object_key from slip.screenshots where share_id=${id}
   union select object_key from slip.staged_uploads where share_id=${id}
   on conflict do nothing`;
  await tx`delete from slip.staged_uploads where share_id=${id}`;
  await tx`delete from slip.version_images where share_id=${id}`;
  await tx`delete from slip.screenshots where share_id=${id}`;
}

export async function cleanObjects(sql: Sql) {
  await sql`delete from slip.upload_attempts where tried_at<=slip.policy_now()-interval '10 minutes'`;
  // Deleting the locked row and enqueuing its key must commit together.
  await sql`with expired as (delete from slip.staged_uploads where generation in
   (select generation from slip.staged_uploads where lease_until<=slip.policy_now() for update skip locked)
   returning object_key)
   insert into slip.object_deletions(object_key) select object_key from expired
   where not exists(select 1 from slip.screenshots s where s.object_key=expired.object_key)
   on conflict do nothing`;
  const { SUPABASE_URL, SLIP_STORAGE_KEY } = process.env;
  if (!SUPABASE_URL || !SLIP_STORAGE_KEY) {
    if ((await sql`select 1 from slip.object_deletions limit 1`).length)
      throw Error('Storage credentials required');
    return;
  }
  const files = storage(SUPABASE_URL, SLIP_STORAGE_KEY).from(bucket);
  // A writer can finish after its lease was reclaimed, even after the worker removed
  // the first job. Only sweep aged immutable keys from our dedicated prefix.
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await files.list('stage', {
      limit: 100,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw Error('Cannot list storage');
    for (const file of data) {
      if (!/^[\da-f-]{36}$/.test(file.name) || !(Date.parse(file.created_at ?? '') < Date.now() - 86400000))
        continue;
      const key = 'stage/' + file.name;
      await sql`insert into slip.object_deletions(object_key) select ${key}::text
       where not exists(select 1 from slip.staged_uploads where object_key=${key})
       and not exists(select 1 from slip.screenshots where object_key=${key}) on conflict do nothing`;
    }
    if (data.length < 100) break;
  }
  for (;;) {
    const claim = randomUUID();
    const [job] =
      await sql`update slip.object_deletions set claim=${claim},attempts=attempts+1,lease_until=slip.policy_now()+interval '5 minutes'
    where object_key=(select d.object_key from slip.object_deletions d
    where (d.lease_until is null or d.lease_until<=slip.policy_now())
    and not exists(select 1 from slip.staged_uploads where object_key=d.object_key)
    and not exists(select 1 from slip.screenshots where object_key=d.object_key)
    order by d.attempts,d.object_key limit 1 for update skip locked) returning object_key`;
    if (!job) break;
    try {
      const { error } = await files.remove([job.object_key]);
      if (error) throw Error('Object removal failed');
      await sql`delete from slip.object_deletions where claim=${claim}`;
    } catch (error) {
      await sql`update slip.object_deletions set claim=null,lease_until=null where claim=${claim}`;
      throw error;
    }
  }
}
