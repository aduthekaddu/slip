import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { runner } from './env.ts';

export type ShareRow = {
  id: string;
  slug: string;
  visibility: string;
  current_version: number;
  versions: number;
};

export type RowCounts = { shares: number; versions: number; links: number };

export async function withDatabase<T>(use: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = postgres(runner.databaseUrl, { max: 1, onnotice: () => {} });
  try {
    return await use(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export async function accountId(email: string): Promise<string> {
  const rows = await withDatabase((sql) => sql<{ id: string }[]>`select id from auth.users where email = ${email}`);
  const id = rows[0]?.id;
  if (!id) throw new Error('The test account has no row in auth.users.');
  return id;
}

// Every share the account owns, oldest first, with how many versions each one holds.
export function sharesOf(email: string): Promise<ShareRow[]> {
  return withDatabase(
    (sql) => sql<ShareRow[]>`
      select s.id, s.slug, s.visibility, s.current_version,
        (select count(*)::int from slip.versions v where v.share_id = s.id) as versions
      from slip.shares s
      join auth.users u on u.id = s.owner_id
      where u.email = ${email}
      order by s.created_at, s.slug
    `,
  );
}

export async function versionCount(shareId: string): Promise<number> {
  const rows = await withDatabase(
    (sql) => sql<{ count: number }[]>`select count(*)::int as count from slip.versions where share_id = ${shareId}`,
  );
  return rows[0]?.count ?? 0;
}

export async function rowCounts(): Promise<RowCounts> {
  const rows = await withDatabase(
    (sql) => sql<RowCounts[]>`
      select
        (select count(*)::int from slip.shares) as shares,
        (select count(*)::int from slip.versions) as versions,
        (select count(*)::int from slip.links) as links
    `,
  );
  const counts = rows[0];
  if (!counts) throw new Error('The row counts query returned nothing.');
  return counts;
}

// Takes a slug out of circulation the way another owner's first publish would.
export async function claimSlug(ownerId: string, slug: string): Promise<void> {
  await withDatabase((sql) =>
    sql.begin(async (tx) => {
      await tx`insert into slip.slug_reservations(slug,claim_key) values (${slug},${randomBytes(32)})`;
      const [share] = await tx<{ id: string }[]>`
        insert into slip.shares (owner_id, slug, visibility, current_version)
        values (${ownerId}, ${slug}, 'public', 1)
        returning id
      `;
      if (!share) throw new Error('The slug could not be claimed for the test.');
      await tx`insert into slip.versions (share_id, number, source) values (${share.id}, 1, 'taken')`;
    }),
  );
}
