import { SLIP_SECRET } from 'astro:env/server';
import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { Visibility } from '../rules.ts';
import { newLinkToken, receiptKey, sealToken, tokenDigest, verifiedToken } from './crypto.ts';
import { appOrigin } from './http.ts';

const key = receiptKey(SLIP_SECRET);

export async function lockOwner(sql: TransactionSql, owner: string) {
  await sql`select pg_advisory_xact_lock(hashtextextended(${owner},0))`;
}

export async function issue(sql: TransactionSql, owner: string, share: string) {
  const id = randomUUID();
  const token = newLinkToken();
  const sealed = sealToken(key, owner + ':' + id, token);
  await sql`insert into slip.links (id,share_id,token_digest,sealed_token)
    values (${id},${share},${tokenDigest(token)},${sealed})`;
}

export async function retire(sql: TransactionSql, share: string) {
  await sql`update slip.links set retired_at=statement_timestamp(), sealed_token=null
    where share_id=${share} and retired_at is null`;
}

export type Destination = { destination: Visibility | 'disabled'; link_id: string | null };

type LinkRow = {
  slug: string;
  visibility: Visibility;
  enabled: boolean;
  id: string | null;
  sealed_token: Buffer;
  token_digest: Buffer;
};

// Check policy with the selected version and active link, including on receipt replay.
// A mismatch acknowledges a committed version without decrypting a replacement link.
export async function destination(
  sql: TransactionSql,
  owner: string,
  share: string,
  number?: number,
  prior?: Destination,
) {
  const [row] = await sql<LinkRow[]>`
    select s.slug,s.visibility,slip.enabled(s) as enabled,l.id,l.sealed_token,l.token_digest
    from slip.shares s
    join slip.versions v on v.share_id=s.id and v.number=coalesce(${number ?? null}::int,s.current_version)
    left join slip.links l on l.share_id=s.id and l.retired_at is null
    where s.id=${share} and s.owner_id=${owner} and s.deleted_at is null
  `;
  if (!row?.enabled || (prior && (prior.destination !== row.visibility || prior.link_id !== row.id))) {
    return { url: null, linkId: null };
  }
  if (row.visibility === 'public') return { url: appOrigin + '/share/' + row.slug, linkId: null };
  if (!row.id) throw Error('Missing active link');
  const token = verifiedToken(key, owner, row.id, row.sealed_token, row.token_digest);
  return { url: appOrigin + '/l/' + token, linkId: row.id };
}
