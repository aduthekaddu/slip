import type { APIRoute } from 'astro';
import { requestWriter } from '../../../lib/server/guest.ts';
import { randomUUID, createHash } from 'node:crypto';
import sharp from 'sharp';
import { db } from '../../../lib/server/db.ts';
import { lockOwner } from '../../../lib/server/links.ts';
import { isSameOrigin, json, positiveInt, uuid } from '../../../lib/server/http.ts';
import { maxBytes, maxUploadBody, maxPixels, allowedTypes } from '../../../lib/images.ts';
import { storage, bucket } from '../../../../scripts/bucket.ts';
import { SUPABASE_URL, SLIP_SECRET } from 'astro:env/server';
import { claimKey } from '../../../lib/server/crypto.ts';

const limit = Number(process.env.SLIP_UPLOAD_LIMIT ?? 40);
if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid upload limit');
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const fail = (code: string, status = 422) => json({ code }, status);

async function multipart(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxUploadBody) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return new Response(Buffer.concat(parts), {
    headers: { 'Content-Type': request.headers.get('content-type')! },
  }).formData();
}

async function inspect(buffer: Buffer, type: string) {
  try {
    const decoder = sharp(buffer, { limitInputPixels: maxPixels, failOn: 'error' });
    const meta = await decoder.metadata();
    if (!allowedTypes.includes(type) || 'image/' + meta.format !== type || (meta.pages ?? 1) !== 1)
      return 'format';
    if (meta.width * meta.height > maxPixels) return 'pixels';
    await decoder.stats();
    return { width: meta.autoOrient.width, height: meta.autoOrient.height };
  } catch (error) {
    return error instanceof Error && /pixel limit/i.test(error.message) ? 'pixels' : 'format';
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  if (!isSameOrigin(request)) return fail('forbidden', 403);
  const writer = await requestWriter(locals, request, 'upload');
  if (writer instanceof Response) return writer;
  const owner = writer.id;
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data;')) return fail('bad_request', 415);
  const allowed = await db().begin(async (sql) => {
    await lockOwner(sql, owner);
    const [usage] =
      await sql`select count(*)::int used from slip.upload_attempts where owner_id=${owner} and tried_at>slip.policy_now()-interval '10 minutes'`;
    if (usage.used >= limit) return false;
    if (writer.kind === 'guest') {
      if (usage.used >= 8) return false;
      await sql`select pg_advisory_xact_lock(hashtext('slip.upload_attempts'), 0)`;
      const [total] = await sql`select count(*) as used from slip.upload_attempts u
        join slip.writers w on w.id = u.owner_id where w.account_id is null
        and u.tried_at > slip.policy_now() - interval '10 minutes'`;
      if (total.used >= 24) return false;
    }
    await sql`insert into slip.upload_attempts(owner_id) values (${owner})`;
    return true;
  });
  if (!allowed) return fail('rate_limited', 429);
  const data = await multipart(request).catch(() => null);
  if (!data) return fail('size');
  if (data.get('expectedAccount') !== owner) return fail('account_changed', 409);
  const file = data.get('file'),
    fileId = data.get('fileId'),
    requestId = data.get('requestId'),
    digest = data.get('digest');
  const share = data.get('shareId'),
    base = share ? Number(data.get('base')) : null;
  const fields = [
    'file',
    'fileId',
    'requestId',
    'digest',
    'expectedAccount',
    ...(share ? ['shareId', 'base'] : []),
  ];
  if (
    [...data.keys()].length !== fields.length ||
    fields.some((k) => !data.has(k)) ||
    !(file instanceof File) ||
    typeof fileId !== 'string' ||
    !uuid.test(fileId) ||
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    typeof digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    (share !== null && (typeof share !== 'string' || !uuid.test(share) || !positiveInt(base)))
  )
    return fail('bad_request', 400);
  if (file.size > maxBytes) return fail('size');
  const bytes = Buffer.from(await file.arrayBuffer());
  if (sha(bytes) !== digest) return fail('digest');
  const meta = await inspect(bytes, file.type);
  if (typeof meta === 'string') return fail(meta);
  const generation = randomUUID(),
    key = 'stage/' + generation;
  const start = await db().begin(async (sql) => {
    await lockOwner(sql, owner);
    if (share) {
      const [s] =
        await sql`select current_version from slip.shares where id=${share} and owner_id=${owner} and deleted_at is null for update`;
      if (!s) return fail('not_found', 404);
      if (s.current_version !== base) return json({ code: 'conflict', current: s.current_version }, 409);
    }
    if (
      (
        await sql`select 1 from slip.publish_receipts where owner_id=${owner} and request_id=${requestId}
      union all select 1 from slip.slug_reservations where claim_key=${claimKey(SLIP_SECRET, owner, requestId)}`
      ).length
    )
      return fail('request_reused', 409);
    const stages =
      await sql`select *,lease_until>slip.policy_now() live from slip.staged_uploads where owner_id=${owner} and request_id=${requestId} order by file_id for update`;
    const prior = stages.find((row) => row.file_id === fileId);
    if (prior) {
      if (prior.digest !== digest || prior.share_id !== share || prior.base !== base)
        return fail('request_reused', 409);
      if (prior.state === 'ready' && prior.live) return json({ ready: true });
      if (prior.live) return fail('waiting', 409);
      await sql`insert into slip.object_deletions(object_key) values(${prior.object_key}) on conflict do nothing`;
      await sql`delete from slip.staged_uploads where generation=${prior.generation}`;
    } else if (stages.length >= 8) return fail('count');
    await sql`insert into slip.staged_uploads(owner_id,request_id,file_id,digest,share_id,base,object_key,generation,state,lease_until,width,height,bytes,mime)
   values(${owner},${requestId},${fileId},${digest},${share},${base},${key},${generation},'writing',slip.policy_now()+interval '5 minutes',${meta.width},${meta.height},${file.size},${file.type})`;
    return null;
  });
  if (start) return start;
  const renew = setInterval(
    () =>
      void db()`update slip.staged_uploads set lease_until=slip.policy_now()+interval '5 minutes'
   where generation=${generation} and state='writing' and lease_until>slip.policy_now()`.catch(() => {}),
    60000,
  );
  try {
    const files = storage(SUPABASE_URL, process.env.SLIP_STORAGE_KEY!).from(bucket);
    const result = await files.upload(key, bytes, { contentType: file.type, upsert: false }).catch(() => null);
    let written = result?.data != null;
    if (!written) {
      const match = await files.download(key).catch(() => null);
      written = !!match?.data && sha(Buffer.from(await match.data.arrayBuffer())) === digest;
    }
    const ready = await db().begin(async (sql) => {
      if (
        written &&
        (
          await sql`update slip.staged_uploads set state='ready',lease_until=slip.policy_now()+interval '24 hours'
    where generation=${generation} and state='writing' and lease_until>slip.policy_now()`
        ).count
      )
        return true;
      await sql`delete from slip.staged_uploads where generation=${generation}`;
      await sql`insert into slip.object_deletions(object_key) values(${key}) on conflict do nothing`;
      return false;
    });
    return ready ? json({ ready: true }) : fail('retry', 503);
  } finally {
    clearInterval(renew);
  }
};
