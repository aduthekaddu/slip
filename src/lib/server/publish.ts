import { SLIP_SECRET } from 'astro:env/server';
import { createHash } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  isVisibility, noteProblem, readSlugField,
  type Format, type PublishFailure, type PublishedShare, type Visibility,
} from '../rules.ts';
import { deriveKey, newLinkToken, openToken, sealToken, slugCandidate, slugKey, tokenDigest } from './crypto.ts';
import { db } from './db.ts';
import { appOrigin } from './http.ts';

type Command = { requestId: string; source: string; format: Format; legacy: boolean; hash: Buffer } & (
  | { kind: 'create'; slug: string | null; visibility: Visibility }
  | { kind: 'edit'; shareId: string; base: number }
);
type ParsedPublish =
  | { ok: true; command: Command }
  | { ok: false; status: 400 }
  | { ok: false; status: 422; failure: PublishFailure };
type Share = { id: string; slug: string; visibility: Visibility; version: number };
type IssuedLink = { id: string; token: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const candidateKey = slugKey(SLIP_SECRET);
const receiptKey = deriveKey(SLIP_SECRET, 'slip/publish-receipts/v1');

function setting(name: string, fallback: number): number {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Invalid ${name}`);
  return n;
}

const limit = setting('SLIP_PUBLISH_LIMIT', 60);
const windowSeconds = setting('SLIP_PUBLISH_WINDOW_SECONDS', 600);

function fingerprint(...fields: unknown[]): Buffer {
  return createHash('sha256').update(JSON.stringify(fields)).digest();
}

export function parsePublishRequest(body: unknown): ParsedPublish {
  if (typeof body !== 'object' || body === null) return { ok: false, status: 400 };
  const { kind, requestId, source, slug, visibility, shareId, base, format } = body as Record<string, unknown>;
  if (typeof requestId !== 'string' || !uuid.test(requestId) || typeof source !== 'string') {
    return { ok: false, status: 400 };
  }
  const problem = noteProblem(source);
  if (format !== undefined && format !== 'markdown' && format !== 'plain') {
    return { ok: false, status: 422, failure: { code: 'invalid', fields: { format: 'unknown' } } };
  }
  const common = { requestId: requestId.toLowerCase(), source, format: (format ?? 'plain') as Format, legacy: format === undefined };
  // Preserve the exact old JSON tuple when publishing or retrying plain text.
  const suffix = format === 'markdown' ? [format] : [];
  if (kind === 'edit') {
    if (typeof shareId !== 'string' || !uuid.test(shareId) ||
        typeof base !== 'number' || !Number.isSafeInteger(base) || base < 1) {
      return { ok: false, status: 400 };
    }
    if (problem) return { ok: false, status: 422, failure: { code: 'invalid', fields: { source: problem } } };
    return { ok: true, command: { ...common, kind, shareId, base, hash: fingerprint(kind, shareId, base, source, ...suffix) } };
  }
  if (kind !== 'create' || typeof slug !== 'string' || !isVisibility(visibility)) return { ok: false, status: 400 };
  const field = readSlugField(slug);
  if (problem || !field.ok) {
    const fields = { ...(problem && { source: problem }), ...(!field.ok && { slug: field.problem }) };
    return { ok: false, status: 422, failure: { code: 'invalid', fields } };
  }
  // Compare the original payload on retry, even if two spellings normalize to the same slug.
  const hash = fingerprint(kind, slug, visibility, source, ...suffix);
  return { ok: true, command: { ...common, kind, slug: field.slug, visibility, hash } };
}

// Only the issuing owner's receipt can recover a token, and only for the current link.
async function activeLink(sql: TransactionSql, owner: string, shareId: string): Promise<IssuedLink | null> {
  const [row] = await sql<{ id: string; sealed_token: Buffer; token_digest: Buffer }[]>`
    select l.id, r.sealed_token, l.token_digest
    from slip.links l join slip.publish_receipts r on r.link_id = l.id
    where l.share_id = ${shareId} and r.owner_id = ${owner} and r.sealed_token is not null
    for share of l
  `;
  if (!row) return null;
  const token = openToken(receiptKey, `${owner}:${row.id}`, row.sealed_token);
  return tokenDigest(token).equals(row.token_digest) ? { id: row.id, token } : null;
}

function result(share: Share, link: IssuedLink | null, replayed: boolean): PublishedShare {
  const { id, slug, visibility, version } = share;
  const path = link ? `/l/${link.token}` : `/share/${slug}`;
  return { shareId: id, slug, visibility, version, url: appOrigin + path, replayed };
}

async function replay(sql: TransactionSql, owner: string, command: Command): Promise<PublishedShare | PublishFailure | null> {
  const [prior] = await sql<(Share & { payload_hash: Buffer; link_id: string | null })[]>`
    select s.id, s.slug, s.visibility, r.version, r.payload_hash, r.link_id
    from slip.publish_receipts r join slip.shares s on s.id = r.share_id
    where r.owner_id = ${owner} and s.owner_id = ${owner} and r.request_id = ${command.requestId}
    for share of s
  `;
  if (!prior) return null;
  if (!prior.payload_hash.equals(command.hash)) return { code: 'request_reused' };
  if (prior.visibility === 'public' && !prior.link_id) return result(prior, null, true);
  if (prior.visibility !== 'link') return { code: 'not_found' };
  const link = await activeLink(sql, owner, prior.id);
  return link && link.id === prior.link_id ? result(prior, link, true) : { code: 'not_found' };
}

async function claim(sql: TransactionSql, owner: string, command: Extract<Command, { kind: 'create' }>): Promise<Share | null> {
  for (let attempt = 0; ; attempt++) {
    const slug = command.slug ?? slugCandidate(candidateKey, owner, command.requestId, attempt);
    const [share] = await sql<Share[]>`
      insert into slip.shares (owner_id, slug, visibility, current_version)
      values (${owner}, ${slug}, ${command.visibility}, 1)
      on conflict (slug) do nothing
      returning id, slug, visibility, current_version as version
    `;
    if (share) return share;
    if (command.slug !== null) return null;
  }
}

export async function publish(owner: string, command: Command): Promise<PublishedShare | PublishFailure> {
  return db().begin(async (sql): Promise<PublishedShare | PublishFailure> => {
    // Serialize this owner's receipt lookup and quota check across all app instances.
    // Exact retries consume no quota and take precedence over stale base versions.
    await sql`select pg_advisory_xact_lock(hashtextextended(${owner}, 0))`;
    const prior = await replay(sql, owner, command);
    if (prior) return prior;
    const [usage] = await sql<{ used: number }[]>`
      select count(*)::int as used from slip.publish_receipts
      where owner_id = ${owner} and created_at > statement_timestamp() - make_interval(secs => ${windowSeconds})
    `;
    if (usage.used >= limit) return { code: 'rate_limited' };

    let share: Share;
    let link: IssuedLink | null = null;
    let sealed: Buffer | null = null;
    if (command.kind === 'create') {
      const created = await claim(sql, owner, command);
      if (!created) return { code: 'slug_taken' };
      share = created;
      if (share.visibility === 'link') {
        const token = newLinkToken();
        const [row] = await sql<{ id: string }[]>`
          insert into slip.links (share_id, token_digest) values (${share.id}, ${tokenDigest(token)}) returning id
        `;
        link = { id: row.id, token };
        sealed = sealToken(receiptKey, `${owner}:${row.id}`, token);
      }
    } else {
      const [current] = await sql<Share[]>`
        select id, slug, visibility, current_version as version from slip.shares
        where id = ${command.shareId} and owner_id = ${owner} for update
      `;
      if (!current) return { code: 'not_found' };
      if (current.version !== command.base) return { code: 'conflict', current: current.version };
      if (current.visibility === 'link') {
        link = await activeLink(sql, owner, current.id);
        if (!link) return { code: 'not_found' };
      }
      share = { ...current, version: current.version + 1 };
      await sql`update slip.shares set current_version = ${share.version} where id = ${share.id}`;
    }

    await sql`insert into slip.versions (share_id, number, source) values (${share.id}, ${share.version}, ${command.source})`;
    await sql`
      insert into slip.publish_receipts (owner_id, request_id, payload_hash, share_id, version, link_id, sealed_token)
      values (${owner}, ${command.requestId}, ${command.hash}, ${share.id}, ${share.version}, ${link?.id ?? null}, ${sealed})
    `;
    return result(share, link, false);
  });
}
