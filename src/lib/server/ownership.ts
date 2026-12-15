import type { Format, Visibility } from '../rules.ts';
import { db } from './db.ts';
import { imageList, versionNumber, type ShortNote } from './read.ts';

type Policy = {
  id: string;
  slug: string;
  visibility: Visibility;
  current: number;
  revision: number;
  publicEditing: boolean;
  expires: Date | null;
  expired: boolean;
  revoked: boolean;
  enabled: boolean;
};

export function accessLabel(s: Policy) {
  return [
    s.visibility === 'private' ? 'Private' : s.visibility === 'public' ? 'Public' : 'Link-only',
    s.revoked && 'Revoked',
    s.expires &&
      (s.expired ? 'Expired' : 'Expires') + ' ' + s.expires.toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
  ]
    .filter(Boolean)
    .join(' · ');
}

function policy() {
  return db()`s.id,s.slug,s.visibility,s.current_version as current,s.policy_revision as revision,s.public_editing as "publicEditing",
    s.expires_at as expires,s.revoked_at is not null as revoked,
    coalesce(s.expires_at <= slip.policy_now(),false) as expired,slip.enabled(s) as enabled`;
}

export async function library(owner: string, search: string, page: number) {
  const rows = await db()<(Policy & { date: Date })[]>`
    select ${policy()},v.published_at as date
    from slip.shares s join slip.versions v on v.share_id=s.id and v.number=s.current_version
    where s.owner_id=${owner} and s.deleted_at is null and strpos(s.slug,${search}) > 0
    order by v.published_at desc, s.slug limit 21 offset ${(page - 1) * 20}
  `;
  return { shares: rows.slice(0, 20), more: rows.length > 20 };
}

export type OwnedNote = ShortNote & Policy & { recipients: string[]; protectedLink: boolean };
export async function ownedNote(owner: string | undefined, slug: string, selected: string | null = null) {
  if (!owner) return null;
  const version = selected === null ? null : versionNumber(selected);
  if (selected !== null && !version) return null;
  const [note] = await db()<OwnedNote[]>`
    select ${policy()},${imageList()},exists(select 1 from slip.links l where l.share_id=s.id and l.password_hash is not null) as "protectedLink",array(select email from slip.invitations i where i.share_id=s.id and s.visibility='private' order by email) recipients,true as owner,v.number as version,v.source,v.format,v.published_at as "publishedAt"
    from slip.shares s join slip.versions v on v.share_id=s.id and v.number=coalesce(${version}::int,s.current_version)
    where s.slug=${slug} and s.owner_id=${owner} and s.deleted_at is null
  `;
  return note ?? null;
}

export function history(owner: string, note: OwnedNote) {
  return db()<{ number: number; format: Format; date: Date }[]>`
    select v.number,v.format,v.published_at as date
    from slip.shares s join slip.versions v on v.share_id=s.id
    where s.id=${note.id} and s.owner_id=${owner} and s.deleted_at is null and v.number<=${note.current}
    order by v.number desc
  `;
}
