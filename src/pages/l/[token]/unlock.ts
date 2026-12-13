import type { APIRoute } from 'astro';
import { randomBytes } from 'node:crypto';
import { db } from '../../../lib/server/db.ts';
import { refuseJsonRequest, readJson, json, secureCookies } from '../../../lib/server/http.ts';
import { tokenDigest } from '../../../lib/server/crypto.ts';
import { validPassword, cookieFor, matches } from '../../../lib/server/passwords.ts';

const limit = Number(process.env.SLIP_UNLOCK_LIMIT ?? 10);
if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid unlock limit');
const missing = () => json({ code: 'not_found' }, 404);

export const POST: APIRoute = async ({ request, params, cookies }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  const token = params.token ?? '';
  if (!secureCookies || !/^[A-Za-z0-9_-]{32}$/.test(token)) return missing();
  const body = (await readJson(request)) as Record<string, unknown> | null;
  if (!body || Object.keys(body).length !== 1 || !validPassword(body.password))
    return json({ code: 'invalid' }, 422);
  const digest = tokenDigest(token);
  const candidate = await db().begin(async (sql) => {
    const [link] =
      await sql`select l.id,l.password_hash,l.grant_revision from slip.shares s join slip.links l on l.share_id=s.id
    where s.visibility='link' and slip.enabled(s) and l.retired_at is null and l.password_hash is not null and l.token_digest=${digest}
    for update of s`;
    if (!link) return null;
    const [usage] =
      await sql`select count(*)::int as used,ceil(extract(epoch from min(tried_at)+interval '10 minutes'-slip.policy_now())) as delay
    from slip.unlock_attempts where link_id=${link.id} and tried_at>slip.policy_now()-interval '10 minutes'`;
    if (usage.used >= limit) {
      const reply = json({ code: 'rate_limited' }, 429);
      reply.headers.set('Retry-After', String(Math.max(1, usage.delay)));
      return reply;
    }
    await sql`insert into slip.unlock_attempts(link_id) values (${link.id})`;
    return link;
  });
  if (!candidate) return missing();
  if (candidate instanceof Response) return candidate;
  const good = await matches(candidate.password_hash, body.password);
  if (good === null) return json({ code: 'busy' }, 503);
  if (!good) return json({ code: 'incorrect' }, 403);
  const handle = randomBytes(32).toString('base64url');
  const granted = await db().begin(async (sql) => {
    const [s] =
      await sql`select s.id from slip.shares s join slip.links l on l.share_id=s.id where l.id=${candidate.id} for update of s`;
    if (!s) return false;
    const rows = await sql`insert into slip.link_grants(digest,share_id,link_id,grant_revision,expires_at)
     select ${tokenDigest(handle)},s.id,l.id,l.grant_revision,slip.policy_now()+interval '1 hour'
     from slip.shares s join slip.links l on l.share_id=s.id
     where s.visibility='link' and slip.enabled(s) and l.id=${candidate.id} and l.retired_at is null
       and l.token_digest=${digest} and l.grant_revision=${candidate.grant_revision} and l.password_hash is not null`;
    return rows.count === 1;
  });
  if (!granted) return missing();
  cookies.set(cookieFor(token), handle, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 3600,
  });
  return json({ ok: true });
};
