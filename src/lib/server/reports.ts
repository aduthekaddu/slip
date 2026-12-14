import { tokenDigest } from './crypto.ts';
import { db } from './db.ts';
import { logFailure } from './log.ts';
import type { ShortNote } from './read.ts';
import type { ReportDestination } from './report-url.ts';

type Reference = Pick<ShortNote, 'id' | 'slug' | 'version'>;

const deliveries = new Map<string, Promise<boolean>>();
export const receiptSeconds = 300;

function loopback(reference: Reference, requestId: string, receiver?: string) {
  const key = [reference.slug, reference.version, requestId].join('/');
  const previous = deliveries.get(key);
  if (previous || !receiver) return previous ?? false;
  if (deliveries.size >= 1024) return false;

  const result = fetch(receiver, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: reference.slug, version: reference.version }),
  }).then(response => response.status === 204, () => false);
  deliveries.set(key, result);
  result.then(received => {
    if (!received) deliveries.delete(key);
    else setTimeout(() => deliveries.delete(key), receiptSeconds * 1000).unref();
  });
  return result;
}

export async function acceptReport(destination: ReportDestination, note: Reference, requestId: string) {
  if (destination.mode === 'loopback') {
    return (await loopback(note, requestId, destination.url)) ? 'accepted' : 'retry';
  }

  try {
    return await db().begin(async sql => {
      await sql`select id from slip.shares where id=${note.id} for update`;
      // Start a fresh statement after the lock wait so expiry uses the current policy clock.
      const [eligible] = await sql`
        select 1 from slip.shares s join slip.versions v on v.share_id=s.id
        where s.id=${note.id} and v.number=${note.version} and s.visibility='public' and slip.enabled(s)`;
      if (!eligible) return 'missing';
      await sql`insert into slip.reports (share_id, version, request_digest)
        values (${note.id}, ${note.version}, ${tokenDigest(requestId)})
        on conflict (share_id, version, request_digest) do nothing`;
      return 'accepted';
    });
  } catch (error) {
    logFailure('report', error);
    return 'retry';
  }
}

export async function hasReceipt(destination: ReportDestination, note: Reference, requestId: string) {
  if (destination.mode === 'loopback') return loopback(note, requestId);
  const [receipt] = await db()`
    select 1 from slip.reports r join slip.shares s on s.id=r.share_id
    where r.share_id=${note.id} and r.version=${note.version} and r.request_digest=${tokenDigest(requestId)}
      and s.visibility='public' and slip.enabled(s)`;
  return !!receipt;
}
