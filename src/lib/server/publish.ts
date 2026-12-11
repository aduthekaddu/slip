import { SLIP_SECRET } from 'astro:env/server';
import {
  isVisibility,
  noteProblem,
  readSlugField,
  type PublishFailure,
  type PublishedShare,
  type Visibility,
} from '../rules.ts';
import { newLinkToken, slugCandidate, slugKey, tokenDigest } from './crypto.ts';
import { db } from './db.ts';
import { appOrigin } from './http.ts';

declare const brand: unique symbol;
type Brand<T, Name extends string> = T & { readonly [brand]: Name };

export type OwnerId = Brand<string, 'OwnerId'>;
export type RequestId = Brand<string, 'RequestId'>;
export type NoteSource = Brand<string, 'NoteSource'>;
export type Slug = Brand<string, 'Slug'>;
export type ShareId = Brand<string, 'ShareId'>;

export type PublishCommand = {
  kind: 'create';
  requestId: RequestId;
  source: NoteSource;
  slug: Slug | null;
  visibility: Visibility;
};

export type PublishResult = PublishedShare & { shareId: ShareId; slug: Slug };

export type ParsedPublish =
  | { ok: true; command: PublishCommand }
  | { ok: false; status: 400 }
  | { ok: false; status: 422; failure: PublishFailure };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const candidateKey = slugKey(SLIP_SECRET);

// Turns the request body into a command, or says why it cannot be one.
export function parsePublishRequest(body: unknown): ParsedPublish {
  if (typeof body !== 'object' || body === null) return { ok: false, status: 400 };
  const { kind, requestId, source, slug, visibility } = body as Record<string, unknown>;
  if (
    kind !== 'create' ||
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    typeof source !== 'string' ||
    typeof slug !== 'string' ||
    !isVisibility(visibility)
  ) {
    return { ok: false, status: 400 };
  }
  const sourceProblem = noteProblem(source);
  const slugField = readSlugField(slug);
  if (sourceProblem || !slugField.ok) {
    const fields = {
      ...(sourceProblem ? { source: sourceProblem } : {}),
      ...(slugField.ok ? {} : { slug: slugField.problem }),
    };
    return { ok: false, status: 422, failure: { code: 'invalid', fields } };
  }
  return {
    ok: true,
    command: {
      kind: 'create',
      requestId: requestId.toLowerCase() as RequestId,
      source: source as NoteSource,
      slug: slugField.slug as Slug | null,
      visibility,
    },
  };
}

// First publish: claim the slug, insert version 1, and point the share at it in one
// transaction. The slug's unique constraint decides the claim; the deferred foreign key
// guarantees the share never commits without its current version.
export async function publish(owner: OwnerId, command: PublishCommand): Promise<PublishResult> {
  return db().begin(async (sql) => {
    const slug = command.slug ?? (slugCandidate(candidateKey, owner, command.requestId, 0) as Slug);
    const [share] = await sql<{ id: ShareId }[]>`
      insert into slip.shares (owner_id, slug, visibility, current_version)
      values (${owner}, ${slug}, ${command.visibility}, 1)
      returning id
    `;
    if (!share) throw new Error('The share insert returned no row.');
    await sql`
      insert into slip.versions (share_id, number, source)
      values (${share.id}, 1, ${command.source})
    `;
    let url = `${appOrigin}/share/${slug}`;
    if (command.visibility === 'link') {
      const token = newLinkToken();
      await sql`insert into slip.links (share_id, token_digest) values (${share.id}, ${tokenDigest(token)})`;
      url = `${appOrigin}/l/${token}`;
    }
    return { shareId: share.id, slug, visibility: command.visibility, version: 1, url, replayed: false };
  });
}
