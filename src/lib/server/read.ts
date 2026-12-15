import type { DisplayImage } from '../images.ts';
import { cookieFor } from './passwords.ts';
import type { AstroCookies, APIRoute, Params } from 'astro';
import type { Format, Visibility } from '../rules.ts';
import { tokenDigest } from './crypto.ts';
import type { Viewer } from './auth.ts';
import { db } from './db.ts';

export type SharedNote = {
  images: DisplayImage[];
  format: Format;
  source: string;
  version: number;
  publishedAt: Date;
};
export type ShortNote = SharedNote & { id: string; slug: string; visibility: Visibility; owner: boolean; publicEditing: boolean; revision: number };

type Address = { slug: string } | { token: string };

export function address(params: Params): Address {
  return params.slug === undefined ? { token: params.token ?? '' } : { slug: params.slug };
}

export function versionNumber(value: string): number | null {
  return /^[1-9][0-9]{0,9}$/.test(value) && Number(value) <= 2147483647 ? Number(value) : null;
}

// Keep version membership in the same database snapshot as authorization.
export function imageList() {
  return db()`coalesce((select json_agg(json_build_object(
    'slot',r.slot,'position',r.position,'ending',r.ending,'alt',r.alt,'imageId',i.id,'width',i.width,'height',i.height
   ) order by r.position) from slip.version_images r join slip.screenshots i on i.id=r.image_id and i.share_id=r.share_id
     where r.share_id=v.share_id and r.version=v.number),'[]'::json) as images`;
}

// A pin selects content. Both paths still check the current policy in this statement.
export async function readVersion(
  at: Address,
  number: string | undefined,
  viewer: Viewer | null,
  cookies: AstroCookies,
  guest?: string,
) {
  const version = number === undefined ? null : versionNumber(number);
  if (number !== undefined && version === null) return null;
  if ('token' in at && !/^[A-Za-z0-9_-]{32}$/.test(at.token)) return null;
  const sql = db();
  const grant = 'token' in at ? cookies.get(cookieFor(at.token))?.value : undefined;
  const challenge =
    'token' in at
      ? sql`l.password_hash is not null and not exists(
      select 1 from slip.link_grants g where g.digest=${grant ? tokenDigest(grant) : null}
        and g.share_id=s.id and g.link_id=l.id and g.grant_revision=l.grant_revision and slip.policy_now()<g.expires_at)`
      : sql`false`;
  const permitted =
    'slug' in at
      ? sql`s.slug = ${at.slug} and (s.visibility = 'public' or s.owner_id = ${viewer?.id ?? null} or
        (s.visibility='private' and exists(select 1 from slip.invitations i
          where i.share_id=s.id and i.account_id=${viewer?.id ?? null} and i.email=${viewer?.email ?? null})))`
      : sql`s.visibility='link' and l.token_digest=${tokenDigest(at.token)}`;
  const [note] = await sql<(ShortNote & { locked: boolean })[]>`
    select ${imageList()},(${challenge}) as locked, s.id, s.slug, s.visibility, s.owner_id is not distinct from ${viewer?.id ?? guest ?? null} as owner,
           s.public_editing as "publicEditing", s.policy_revision as revision,
           v.source, v.format, v.number as version, v.published_at as "publishedAt"
    from slip.shares s join slip.versions v on v.share_id = s.id and v.number = coalesce(${version}::int, s.current_version)
    left join slip.links l on l.share_id=s.id and l.retired_at is null
    where slip.enabled(s) and ${permitted}
  `;
  if (note?.locked) return 'locked' as const;
  return note ?? null;
}

export const raw: APIRoute = async ({ params, locals, request, cookies }) => {
  const selection = await readVersion(address(params), params.number, locals.viewer, cookies);
  const note = selection === 'locked' ? null : selection;
  return new Response(note && request.method !== 'HEAD' ? note.source : null, {
    status: note ? 200 : 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
  });
};
