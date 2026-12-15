import type { APIRoute } from 'astro';
import { requestWriter } from '../../../lib/server/guest.ts';
import { isVisibility, type Visibility } from '../../../lib/rules.ts';
import { db } from '../../../lib/server/db.ts';
import { json, readJson, refuseJsonRequest, positiveInt, uuid } from '../../../lib/server/http.ts';
import { destination, issue, lockOwner, retire } from '../../../lib/server/links.ts';

import { addressOf, lockAddress } from '../../../lib/server/invitations.ts';
import { makeHash, validPassword } from '../../../lib/server/passwords.ts';
import { secureCookies } from '../../../lib/server/http.ts';
const fields = {
  'set-password': ['password'],
  'remove-password': [],
  invite: ['email'],
  'remove-invite': ['email'],
  'set-expiry': ['expiresAt'],
  'clear-expiry': [],
  visibility: ['visibility'],
  'allow-editing': [],
  'stop-editing': [],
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
  public_editing: boolean;
  revoked_at: Date | null;
  expires_at: Date | null;
  enabled: boolean;
  now: Date;
};

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  const writer = await requestWriter(locals, request, 'manage');
  if (writer instanceof Response) return writer;
  const owner = writer.id;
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

  const email = addressOf(body.email);
  const inviting = action === 'invite' || action === 'remove-invite';
  if (writer.kind === 'guest' && (inviting || visibility === 'private')) return json({ code: 'unauthenticated' }, 401);
  if (inviting && (!email || email === locals.viewer?.email))
    return json({ code: 'invalid', fields: { email: 'invalid' } }, 422);
  let encoded: string | null = null;
  if (action === 'set-password') {
    if (!secureCookies || !validPassword(body.password)) return json({ code: 'invalid' }, 422);
    const [owned] =
      await db()`select visibility,policy_revision from slip.shares where id=${shareId} and owner_id=${owner} and deleted_at is null`;
    if (!owned) return json({ code: 'not_found' }, 404);
    if (owned.visibility !== 'link' || owned.policy_revision !== policyRevision)
      return json({ code: 'conflict' }, 409);
    encoded = await makeHash(body.password);
    if (!encoded) return json({ code: 'busy' }, 503);
  }
  return db().begin(async (sql) => {
    await lockOwner(sql, owner);
    if (inviting && email) await lockAddress(sql, email);
    const [s] = await sql<State[]>`
      select s.slug,s.current_version,s.visibility,s.policy_revision,s.public_editing,s.revoked_at,s.expires_at,
        slip.enabled(s) as enabled,slip.policy_now() as now
      from slip.shares s where s.id=${shareId} and owner_id=${owner} and deleted_at is null for update`;
    if (!s) return json({ code: 'not_found' }, 404);
    const conflict = () => json({ code: 'conflict', current: s.current_version }, 409);
    if (s.policy_revision !== policyRevision) return conflict();
    let expiry = s.expires_at;
    let revoked = s.revoked_at;
    let next = s.visibility;
    let deleted = false;
    let publicEditing = s.public_editing && s.enabled;
    switch (action) {
      case 'set-password':
      case 'remove-password':
        if (next !== 'link' || revoked) return conflict();
        if (
          !(
            await sql`update slip.links set password_hash=${encoded} where share_id=${shareId} and retired_at is null
           and (password_hash is not null or ${encoded}::text is not null)`
          ).count
        )
          return conflict();
        break;
      case 'invite':
      case 'remove-invite':
        if (!email || next !== 'private') return conflict();
        if (action === 'invite') {
          const added = await sql`insert into slip.invitations(share_id,email,account_id)
            values(${shareId},${email},(select v.account_id from slip.verified_accounts v join auth.users u on u.id=v.account_id
               where v.email=${email} and lower(u.email)=v.email and u.email_confirmed_at is not null and u.deleted_at is null))
            on conflict do nothing`;
          if (!added.count) return conflict();
        } else if (!(await sql`delete from slip.invitations where share_id=${shareId} and email=${email}`).count)
          return conflict();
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
      case 'allow-editing':
      case 'stop-editing':
        if (!s.enabled || next !== 'public' || publicEditing === (action === 'allow-editing')) return conflict();
        publicEditing = action === 'allow-editing';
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
    if (deleted || next !== 'private') await sql`delete from slip.invitations where share_id=${shareId}`;
    if (s.visibility === 'link') {
      await sql`update slip.links set grant_revision=grant_revision+1 where share_id=${shareId} and retired_at is null`;
      await sql`delete from slip.link_grants where share_id=${shareId}`;
    }
    if (deleted || next !== 'link')
      await sql`update slip.links set password_hash=null where share_id=${shareId} and password_hash is not null`;
    if (deleted || revoked || next !== 'link' || replace) await retire(sql, shareId);
    if (!deleted && !revoked && next === 'link' && (replace || s.visibility !== next || s.revoked_at)) {
      // At most the last revoked or just-replaced link can carry a password.
      const [previous] =
        await sql`select password_hash from slip.links where share_id=${shareId} and password_hash is not null`;
      if (previous)
        await sql`update slip.links set password_hash=null where share_id=${shareId} and password_hash is not null`;
      await issue(sql, owner, shareId);
      if (previous)
        await sql`update slip.links set password_hash=${previous.password_hash} where share_id=${shareId} and retired_at is null`;
    }
    await sql`update slip.shares set visibility=${next},expires_at=${expiry},revoked_at=${revoked},
      public_editing=${publicEditing && next === 'public' && !deleted && !revoked},
      deleted_at=${deleted ? s.now : null},policy_revision=policy_revision+1 where id=${shareId}`;
    if (deleted) return json({ deleted: true });
    const { url } = await destination(sql, owner, shareId);
    return json({ policyRevision: policyRevision + 1, url });
  });
};
