import type { TransactionSql } from 'postgres';

// Called under the writer lock, after replay. Version writes have their own quota.
export async function hasReceiptCapacity(sql: TransactionSql, owner: string, limit: number, windowSeconds: number) {
  const rows = await sql`
    select 1 from slip.publish_receipts
    where owner_id = ${owner} and created_at > statement_timestamp() - make_interval(secs => ${windowSeconds})
    limit 1 offset ${limit - 1}`;
  return rows.length === 0;
}
