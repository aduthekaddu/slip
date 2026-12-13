import type { APIRoute } from 'astro';
import { isVisibility, type Visibility } from '../../../lib/rules.ts';
import { db } from '../../../lib/server/db.ts';
import { json, readJson, refuseJsonRequest, positiveInt, uuid } from '../../../lib/server/http.ts';
import { destination, issue, lockOwner, retire } from '../../../lib/server/links.ts';

import {addressOf,lockAddress} from '../../../lib/server/invitations.ts';
const fields = {
  invite:['email'],
  'remove-invite':['email'],
  'set-expiry': ['expiresAt'],
  'clear-expiry': [],
  visibility: ['visibility'],
  revoke: [],
  reopen: [],
  'replace-link': [],
  delete: ['confirmSlug', 'base'],
};

type State = {
  slug: string;
  visibility: Visibility;
  current_version: number;
  policy_revision: number;
  revoked_at: Date | null;
  expires_at: Date | null;
  enabled: boolean;
  now: Date;
};

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  if (!locals.viewer) return json({ code: 'unauthenticated' }, 401);
  const owner = locals.viewer.id;
  const body = (await readJson(request)) as Record<string, unknown> | null;
  const invalid = () => json({ code: 'bad_request' }, 400);
  if (!body || typeof body !== 'object') return invalid();
  const { shareId, policyRevision, action, expiresAt, visibility, confirmSlug, base } = body;
  if (
    typeof shareId !== 'string' ||
    !uuid.test(shareId) ||
    typeof policyRevision !== 'number' ||
    !Number.isSafeInteger(policyRevision) ||
    policyRevision < 0 ||
    typeof action !== 'string' ||
    !Object.hasOwn(fields, action)
  )
    return invalid();
  const keys = ['action', 'shareId', 'policyRevision', ...fields[action as keyof typeof fields]];
  if (Object.keys(body).length !== keys.length || keys.some((key) => !Object.hasOwn(body, key))) return invalid();
  if (action === 'visibility' && !isVisibility(visibility)) return invalid();
  if (action === 'delete' && (!positiveInt(base) || typeof confirmSlug !== 'string')) return invalid();
  const date = typeof expiresAt === 'string' ? new Date(expiresAt) : null;
  const badDate = () => json({ code: 'invalid', fields: { expiresAt: 'future' } }, 422);
  if (action === 'set-expiry' && (!date || !Number.isFinite(+date) || date.toISOString() !== expiresAt))
    return badDate();

  const email=addressOf(body.email);
  const inviting=action==='invite'||action==='remove-invite';
  if(inviting&&(!email||email===locals.viewer.email))return json({code:'invalid',fields:{email:'invalid'}},422);
  return db().begin(async (sql) => {
    await lockOwner(sql, owner);
    if(inviting&&email)await lockAddress(sql,email);
    const [s] = await sql<State[]>`
      select s.slug,s.current_version,s.visibility,s.policy_revision,s.revoked_at,s.expires_at,
        slip.enabled(s) as enabled,slip.policy_now() as now
      from slip.shares s where s.id=${shareId} and owner_id=${owner} and deleted_at is null for update`;
    if (!s) return json({ code: 'not_found' }, 404);
    const conflict = () => json({ code: 'conflict', current: s.current_version }, 409);
    if (s.policy_revision !== policyRevision) return conflict();
    let expiry = s.expires_at;
    let revoked = s.revoked_at;
    let next = s.visibility;
    let deleted = false;
    switch (action) {
      case 'invite':
      case 'remove-invite':
        if(!email||next!=='private')return conflict();
        if(action==='invite'){
          const added=await sql`insert into slip.invitations(share_id,email,account_id)
            values(${shareId},${email},(select v.account_id from slip.verified_accounts v join auth.users u on u.id=v.account_id
               where v.email=${email} and lower(u.email)=v.email and u.email_confirmed_at is not null and u.deleted_at is null))
            on conflict do nothing`;
          if(!added.count)return conflict();
        }else if(!(await sql`delete from slip.invitations where share_id=${shareId} and email=${email}`).count)return conflict();
        break;
      case 'set-expiry':
        if (!date || date <= s.now) return badDate();
        if (expiry && +date === +expiry) return conflict();
        expiry = date;
        break;
      case 'clear-expiry':
        if (!expiry) return conflict();
        expiry = null;
        break;
      case 'revoke':
        if (revoked) return conflict();
        revoked = s.now;
        break;
      case 'reopen':
        if (!revoked) return conflict();
        revoked = null;
        break;
      case 'visibility':
        if (!isVisibility(visibility) || next === visibility) return conflict();
        next = visibility;
        break;
      case 'replace-link':
        if (!s.enabled || next !== 'link') return conflict();
        break;
      case 'delete':
        if (s.slug !== confirmSlug || base !== s.current_version) return conflict();
        deleted = true;
        break;
      default:
        return invalid();
    }
    const replace = action === 'replace-link';
    if (deleted || revoked || next !== 'link' || replace) await retire(sql, shareId);
    if (!deleted && !revoked && next === 'link' && (replace || s.visibility !== next || s.revoked_at)) {
      await issue(sql, owner, shareId);
    }
    await sql`update slip.shares set visibility=${next},expires_at=${expiry},revoked_at=${revoked},
      deleted_at=${deleted ? s.now : null},policy_revision=policy_revision+1 where id=${shareId}`;
    if (deleted) return json({ deleted: true });
    const { url } = await destination(sql, owner, shareId);
    return json({ policyRevision: policyRevision + 1, url });
  });
};
