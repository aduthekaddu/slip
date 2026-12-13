import { tokenDigest } from './crypto.ts';
import { db } from './db.ts';

export type SharedNote = { source: string; version: number; publishedAt: Date };

// Issued link tokens are 32 base64url characters. Anything else cannot match a link.
const linkToken = /^[A-Za-z0-9_-]{32}$/;

// The latest version behind an active link, checked on every request: the token's digest
// must match the share's link and the share must still be link-only.
export async function readLinkNote(token: string): Promise<SharedNote | null> {
  if (!linkToken.test(token)) return null;
  const [row] = await db()<{ source: string; version: number; published_at: Date }[]>`
    select v.source, v.number as version, v.published_at
    from slip.links l
    join slip.shares s on s.id = l.share_id
    join slip.versions v on v.share_id = s.id and v.number = s.current_version
    where l.token_digest = ${tokenDigest(token)} and s.visibility = 'link'
  `;
  return row ? { source: row.source, version: row.version, publishedAt: row.published_at } : null;
}

export type ShortNote = SharedNote & {
  id: string;
  slug: string;
  visibility: 'public' | 'link';
  owner: boolean;
};

// Use the same predicate for the short reader and editor. No token is fetched.
export async function readShortNote(slug: string, viewer: string | null, edit = false): Promise<ShortNote | null> {
  const [note] = await db()<ShortNote[]>`
    select s.id, s.slug, s.visibility, s.owner_id is not distinct from ${viewer} as owner,
           v.source, v.number as version, v.published_at as "publishedAt"
    from slip.shares s join slip.versions v on v.share_id = s.id and v.number = s.current_version
    where s.slug = ${slug} and (s.owner_id = ${viewer} or (not ${edit} and s.visibility = 'public'))
  `;
  return note ?? null;
}
