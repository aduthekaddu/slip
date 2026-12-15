import type { TransactionSql } from 'postgres';
import { db } from './db.ts';

export function addressOf(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || email.split('@')[0].length > 64 || email.includes('..')) return null;
  return /^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
    email,
  )
    ? email
    : null;
}

// Serialize pending registration with an email callback even when neither
// transaction can see the other's insert yet. Always lock before share rows.
export async function lockAddress(sql: TransactionSql, email: string) {
  await sql`select pg_advisory_xact_lock(hashtextextended(${email},1))`;
}

export async function confirmAccount(account: string, email: string) {
  await db().begin(async (sql) => {
    await lockAddress(sql, email);
    const verified = await sql`insert into slip.verified_accounts(account_id,email)
    select id,lower(email) from auth.users where id=${account} and lower(email)=${email} and email_confirmed_at is not null
    on conflict(account_id) do update set email=excluded.email returning account_id`;
    if (!verified.length) return;
    await sql`insert into slip.writers(id,account_id) values(${account},${account}) on conflict (account_id) do nothing`;
    const shares = await sql`select s.id from slip.shares s join slip.invitations i on i.share_id=s.id
    where i.email=${email} and i.account_id is null and s.visibility='private' and s.deleted_at is null
    order by s.id for update of s`;
    for (const row of shares)
      await sql`update slip.invitations set account_id=${account}
    where share_id=${row.id} and email=${email} and account_id is null
    and not exists(select 1 from slip.invitations where share_id=${row.id} and account_id=${account})`;
  });
}
