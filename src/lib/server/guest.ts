import { SLIP_SECRET } from 'astro:env/server';
import type { AstroCookies } from 'astro';
import { randomUUID } from 'node:crypto';
import { deriveKey, openToken, sealToken } from './crypto.ts';
import { db } from './db.ts';
import { maxUploadBody } from '../images.ts';
import { json, secureCookies } from './http.ts';

const key = deriveKey(SLIP_SECRET, 'slip/guest/v1');
const name = secureCookies ? '__Host-slip-guest' : 'slip-guest';
const lifetime = 90 * 24 * 60 * 60;

export function issueGuest(cookies: AstroCookies) {
  const id = randomUUID();
  const sealed = sealToken(key, name, id + ':' + (Date.now() + lifetime * 1000));
  cookies.set(name, sealed.toString('base64url'), {
    httpOnly: true,
    secure: secureCookies,
    sameSite: 'lax',
    path: '/',
    maxAge: lifetime,
  });
  return id;
}

export function guestId(cookies: AstroCookies) {
  const cookie = cookies.get(name)?.value;
  if (!cookie) return;
  try {
    const [id, expires] = openToken(key, name, Buffer.from(cookie, 'base64url')).split(':');
    if (Number(expires) > Date.now()) return id;
  } catch {
    // An invalid browser credential confers no access.
  }
}

export type Writer = { kind: 'guest' | 'account'; id: string };
const bodyLimits = { publish: 1024 * 1024, manage: 16 * 1024, upload: maxUploadBody };

// Bound attempts independently of the quota on successful writes. The shared
// ceiling still applies when a browser discards its cookie between requests.
export async function requestWriter(
  locals: App.Locals,
  request: Request,
  action: keyof typeof bodyLimits,
): Promise<Writer | Response> {
  if (locals.viewer) return { kind: 'account', id: locals.viewer.id };
  const owner = locals.guest;
  if (!owner) return json({ code: 'unauthenticated' }, 401);
  const length = request.headers.get('content-length');
  if (!length || !/^\d+$/.test(length)) return json({ code: 'bad_request' }, 411);
  if (Number(length) > bodyLimits[action]) return json({ code: 'size' }, 413);
  return db().begin(async (sql): Promise<Writer | Response> => {
    await sql`select pg_advisory_xact_lock(hashtext('slip.guest_requests'), 0)`;
    const [usage] = await sql`select count(*) as total, count(*) filter(where owner_id=${owner}) as own
      from slip.guest_requests where tried_at > statement_timestamp() - interval '10 minutes'`;
    if (usage.total >= 240 || usage.own >= 40) return json({ code: 'rate_limited', unconfirmed: true }, 429);
    await sql`insert into slip.writers(id) values (${owner}) on conflict (id) do nothing`;
    const logged = await sql`insert into slip.guest_requests(owner_id)
      select id from slip.writers where id=${owner} and account_id is null`;
    if (!logged.count) return json({ code: 'account_changed' }, 409);
    return { kind: 'guest', id: owner };
  });
}
