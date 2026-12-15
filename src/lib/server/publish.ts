import { parseImages, validateStages, promote, type Manifest } from './attachments.ts';
import { SLIP_SECRET } from 'astro:env/server';
import { createHash } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  isVisibility,
  noteProblem,
  readSlugField,
  type Format,
  type PublishFailure,
  type PublishSuccess,
  type Visibility,
} from '../rules.ts';
import { claimKey, slugCandidate, slugKey } from './crypto.ts';
import { db } from './db.ts';
import { hasReceiptCapacity } from './receipts.ts';
import type { Writer } from './guest.ts';
import { destination, issue, lockOwner, type Destination } from './links.ts';
import { appOrigin, positiveInt, uuid } from './http.ts';

type Content = { source: string; format: Format };
type Written = Content & { legacy: boolean; images?: Manifest };
type Command = { requestId: string; hash: Buffer } & (
  | { kind: 'restore'; shareId: string; base: number; fromVersion: number }
  | (Written & { kind: 'create'; slug: string | null; visibility: Visibility })
  | (Written & { kind: 'edit'; shareId: string; base: number; publicRevision?: number })
);
type ParsedPublish =
  | { ok: true; command: Command }
  | { ok: false; status: 400 }
  | { ok: false; status: 422; failure: PublishFailure };
type Share = { id: string; slug: string; visibility: Visibility; version: number };
const candidateKey = slugKey(SLIP_SECRET);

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
  const {
    kind,
    requestId,
    source,
    slug,
    visibility,
    shareId,
    base,
    format,
    fromVersion,
    images: input,
    publicRevision,
  } = body as Record<string, unknown>;
  if (typeof requestId !== 'string' || !uuid.test(requestId)) return { ok: false, status: 400 };
  if (kind === 'restore') {
    const allowed = ['kind', 'requestId', 'expectedAccount', 'shareId', 'base', 'fromVersion'];
    if (
      Object.keys(body).some((k) => !allowed.includes(k)) ||
      typeof shareId !== 'string' ||
      !uuid.test(shareId) ||
      !positiveInt(base) ||
      !positiveInt(fromVersion)
    )
      return { ok: false, status: 400 };
    return {
      ok: true,
      command: {
        kind,
        requestId,
        shareId,
        base,
        fromVersion,
        hash: fingerprint(kind, shareId, base, fromVersion),
      },
    };
  }
  if (typeof source !== 'string') {
    return { ok: false, status: 400 };
  }
  const problem = noteProblem(source);
  if (format !== undefined && format !== 'markdown' && format !== 'plain') {
    return { ok: false, status: 422, failure: { code: 'invalid', fields: { format: 'unknown' } } };
  }
  const images = input === undefined ? undefined : parseImages(input, source, format === 'markdown');
  if (images === null)
    return { ok: false, status: 422, failure: { code: 'invalid', fields: { images: 'invalid' } } };
  const common = {
    images,
    requestId: requestId.toLowerCase(),
    source,
    format: (format ?? 'plain') as Format,
    legacy: format === undefined,
  };
  // Preserve the exact old JSON tuple when publishing or retrying plain text.
  const suffix: unknown[] = format === 'markdown' ? [format] : [];
  if (images?.length)
    suffix.push(
      images.map((i) => [i.slot, i.alt, i.position, i.imageId ?? null, i.fileId ?? null, i.digest ?? null]),
    );
  if (kind === 'edit') {
    if (publicRevision !== undefined) {
      if (typeof publicRevision !== 'number' || !Number.isSafeInteger(publicRevision) || publicRevision < 0)
        return { ok: false, status: 400 };
      suffix.push(['public', publicRevision]);
    }
    if (typeof shareId !== 'string' || !uuid.test(shareId) || !positiveInt(base)) {
      return { ok: false, status: 400 };
    }
    if (problem) return { ok: false, status: 422, failure: { code: 'invalid', fields: { source: problem } } };
    return {
      ok: true,
      command: { ...common, kind, shareId, base, publicRevision, hash: fingerprint(kind, shareId, base, source, ...suffix) },
    };
  }
  if (kind !== 'create' || typeof slug !== 'string' || !isVisibility(visibility))
    return { ok: false, status: 400 };
  const field = readSlugField(slug);
  if (problem || !field.ok) {
    const fields = { ...(problem && { source: problem }), ...(!field.ok && { slug: field.problem }) };
    return { ok: false, status: 422, failure: { code: 'invalid', fields } };
  }
  // Compare the original payload on retry, even if two spellings normalize to the same slug.
  const hash = fingerprint(kind, slug, visibility, source, ...suffix);
  return { ok: true, command: { ...common, kind, slug: field.slug, visibility, hash } };
}

// Manual edits and restores always require ownership. A public editor also
// binds its write to the policy it opened, including across off/on changes.
function writeAccess(sql: TransactionSql, writer: string, command: Command) {
  if (command.kind !== 'edit' || command.publicRevision === undefined) return sql`s.owner_id=${writer}`;
  return sql`s.visibility='public' and slip.enabled(s) and s.policy_revision=${command.publicRevision}
    and (s.owner_id=${writer} or s.public_editing)`;
}

async function replay(
  sql: TransactionSql,
  owner: string,
  command: Command,
): Promise<PublishSuccess | PublishFailure | null> {
  const [prior] = await sql<(Share & Destination & { payload_hash: Buffer; deleted: boolean })[]>`
    select s.id,s.slug,s.visibility,s.deleted_at is not null as deleted,r.version,r.payload_hash,r.link_id,r.destination
    from slip.publish_receipts r join slip.shares s on s.id = r.share_id
    where r.owner_id = ${owner} and r.request_id = ${command.requestId} and ${writeAccess(sql, owner, command)}
    for share of s
  `;
  if (!prior) return null;
  if (prior.deleted) return { code: 'not_found' };
  if (!prior.payload_hash.equals(command.hash)) return { code: 'request_reused' };
  const { id, slug, visibility, version } = prior;
  const url = command.kind === 'edit' && command.publicRevision !== undefined
    ? appOrigin + '/share/' + slug
    : (await destination(sql, owner, id, version, prior)).url;
  return { shareId: id, slug, visibility, version, url, replayed: true };
}

async function claim(
  sql: TransactionSql,
  owner: string,
  command: Extract<Command, { kind: 'create' }>,
  key: Buffer,
) {
  for (let attempt = 0; ; attempt++) {
    const slug = command.slug ?? slugCandidate(candidateKey, owner, command.requestId, attempt);
    const rows = await sql`insert into slip.slug_reservations(slug,claim_key)
      values(${slug},${key}) on conflict (slug) do nothing returning slug`;
    if (rows.length) {
      const [share] = await sql<Share[]>`
        insert into slip.shares (owner_id, slug, visibility, current_version)
        values (${owner}, ${slug}, ${command.visibility}, 1)
        returning id, slug, visibility, current_version as version
      `;
      return share;
    }
    if (command.slug !== null) return null;
  }
}

export async function publish(writer: Writer, command: Command): Promise<PublishSuccess | PublishFailure> {
  const owner = writer.id;
  return db().begin(async (sql): Promise<PublishSuccess | PublishFailure> => {
    async function recordReceipt(share: Share, url: string | null, linkId: string | null): Promise<PublishSuccess> {
      const { id, slug, visibility, version } = share;
      await sql`insert into slip.publish_receipts (owner_id,request_id,payload_hash,share_id,version,link_id,destination)
        values (${owner},${command.requestId},${command.hash},${id},${version},${linkId},${url ? visibility : 'disabled'})`;
      return { shareId: id, slug, visibility, version, url, replayed: false };
    }

    await lockOwner(sql, owner);
    const prior = await replay(sql, owner, command);
    if (prior) return prior;
    // A committed create whose receipt has been cleaned up must never fall
    // through to the next generated candidate.
    const key = claimKey(SLIP_SECRET, owner, command.requestId);
    if (
      command.kind === 'create' &&
      (await sql`select 1 from slip.slug_reservations where claim_key=${key}`).length
    ) {
      return { code: 'not_found' };
    }

    const window = writer.kind === 'guest' ? Math.max(600, windowSeconds) : windowSeconds;
    let share: Share;
    let content: Content;
    // Check ownership before reporting a quota failure for an existing share.
    let current: (Share & { author: boolean }) | undefined;
    if (command.kind !== 'create') {
      [current] = await sql<(Share & { author: boolean })[]>`
        select id, slug, visibility, current_version as version, owner_id=${owner} as author from slip.shares s
        where id = ${command.shareId} and ${writeAccess(sql, owner, command)} and deleted_at is null for update
      `;
      if (!current) return { code: 'not_found' };
      if (command.kind === 'edit' && command.publicRevision !== undefined) {
        if (current.version !== command.base) return { code: 'conflict', current: current.version };
        const [previous] = await sql<Content[]>`
          select source,format from slip.versions where share_id=${current.id} and number=${current.version}`;
        const refs = await sql`select slot,alt,image_id from slip.version_images
          where share_id=${current.id} and version=${current.version} order by position`;
        const sameImages = refs.length === (command.images?.length ?? 0) && refs.every((ref, i) => {
          const item = command.images?.[i];
          return item && ref.image_id === item.imageId && ref.slot === item.slot && ref.alt === item.alt;
        });
        if (!current.author && (!sameImages || command.format !== previous.format)) return { code: 'keep_images' };
        if (sameImages && command.source === previous.source && command.format === previous.format) {
          if (!(await hasReceiptCapacity(sql, owner, limit, window))) return { code: 'rate_limited' };
          return recordReceipt(current, appOrigin + '/share/' + current.slug, null);
        }
      }
    }
    await sql`delete from slip.publish_events where owner_id=${owner} and
      created_at <= statement_timestamp() - make_interval(secs => ${window})`;
    const [usage] = await sql`select count(*)::int as used from slip.publish_events where owner_id=${owner}`;
    if (usage.used >= limit) return { code: 'rate_limited' };
    if (writer.kind === 'guest') {
      if (usage.used >= 5) return { code: 'rate_limited' };
      await sql`select pg_advisory_xact_lock(hashtext('slip.publish_events'), 0)`;
      const [total] = await sql`select count(*) as used from slip.publish_events e
        join slip.writers w on w.id = e.owner_id where w.account_id is null
        and e.created_at > statement_timestamp() - interval '10 minutes'`;
      if (total.used >= 30) return { code: 'rate_limited' };
    }

    if (command.kind !== 'create' && current && current.version !== command.base)
      return { code: 'conflict', current: current.version };
    if (
      command.kind === 'edit' &&
      command.images === undefined &&
      (await sql`select 1 from slip.version_images where share_id=${command.shareId} and version=${command.base}`)
        .length
    )
      return { code: 'refresh_required' };
    if (command.kind !== 'restore' && command.images) {
      const failure = await validateStages(
        sql,
        owner,
        command.requestId,
        command.images,
        current?.id ?? null,
        current?.version ?? null,
      );
      if (failure) return failure;
    }
    if (command.kind === 'create') {
      const created = await claim(sql, owner, command, key);
      if (!created) return { code: 'slug_taken' };
      share = created;
      content = command;
      if (share.visibility === 'link') await issue(sql, owner, share.id);
    } else {
      if (!current) return { code: 'not_found' };
      if (current.version !== command.base) return { code: 'conflict', current: current.version };
      if (command.kind === 'restore') {
        const [source] = await sql<Content[]>`
          select source,format from slip.versions where share_id=${current.id} and number=${command.fromVersion}`;
        if (!source) return { code: 'not_found' };
        if (command.fromVersion >= command.base) return { code: 'invalid', fields: { fromVersion: 'earlier' } };
        content = source;
      } else {
        if (
          command.legacy &&
          (
            await sql`select 1 from slip.versions where share_id=${current.id}
              and number=${command.base} and format='markdown'`
          ).length
        ) {
          return { code: 'refresh_required' };
        }
        content = command;
      }
      share = { ...current, version: current.version + 1 };
      await sql`update slip.shares set current_version = ${share.version} where id = ${share.id}`;
    }

    const { id, slug, version } = share;
    await sql`insert into slip.versions (share_id, number, source, format, published_at)
      values (${id}, ${version}, ${content.source}, ${content.format}, clock_timestamp())`;
    if (command.kind === 'restore') {
      await sql`insert into slip.version_images(share_id,version,slot,image_id,position,ending,alt)
        select share_id,${version},slot,image_id,position,ending,alt from slip.version_images
        where share_id=${id} and version=${command.fromVersion}`;
    } else if (command.images?.length) await promote(sql, owner, command.requestId, command.images, id, version);
    const { url, linkId } = current && !current.author
      ? { url: appOrigin + '/share/' + slug, linkId: null }
      : await destination(sql, owner, id, version);
    await sql`insert into slip.publish_events(owner_id) values(${owner})`;
    return recordReceipt(share, url, linkId);
  });
}
