// Run only by the disposable-stack runner, before applying the new migrations.
import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { deriveKey, newLinkToken, sealToken, tokenDigest } from '../../src/lib/server/crypto.ts';

export async function seedLegacy(stack: { apiUrl: string; dbUrl: string }, admin: string, secret: string) {
  const email = 'upgrade-' + randomUUID() + '@example.test';
  const result = await fetch(stack.apiUrl + '/auth/v1/admin/users', {
    method: 'POST',
    headers: { apikey: admin, Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (!result.ok) throw Error('Local Auth fixture failed: ' + result.status);
  const { id: owner } = await result.json();
  const sql = postgres(stack.dbUrl, { max: 1, onnotice: () => {} });
  const token = newLinkToken();
  const key = deriveKey(secret, 'slip/publish-receipts/v1');
  const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest();
  const pending = {
    kind: 'create',
    slug: randomUUID(),
    visibility: 'link',
    source: randomUUID(),
    requestId: randomUUID(),
  };
  const latest = randomUUID(),
    publicSlug = randomUUID(),
    publicSource = randomUUID();
  const editId = randomUUID();
  try {
    await sql.begin(async (tx) => {
      for (const visibility of ['link', 'public']) {
        const link = visibility === 'link';
        const slug = link ? pending.slug : publicSlug,
          source = link ? pending.source : publicSource;
        const id = randomUUID(),
          linkId = link ? randomUUID() : null;
        await tx`insert into slip.shares(id,owner_id,slug,visibility,current_version) values(${id},${owner},${slug},${visibility},${link ? 2 : 1})`;
        await tx`insert into slip.versions(share_id,number,source) values(${id},1,${source})`;
        if (linkId) {
          await tx`insert into slip.versions(share_id,number,source) values(${id},2,${latest})`;
          await tx`insert into slip.links(id,share_id,token_digest) values(${linkId},${id},${tokenDigest(token)})`;
          await tx`insert into slip.publish_receipts(owner_id,request_id,payload_hash,share_id,version,link_id)
              values(${owner},${editId},${hash('edit', id, 1, latest)},${id},2,${linkId})`;
        }
        await tx`insert into slip.publish_receipts(owner_id,request_id,payload_hash,share_id,version,link_id,sealed_token)
          values(${owner},${link ? pending.requestId : randomUUID()},${hash('create', slug, visibility, source)},${id},1,${linkId},
          ${linkId ? sealToken(key, owner + ':' + linkId, token) : null})`;
      }
    });
    return { owner, email, token, pending, latest, publicSlug, publicSource, editId };
  } finally {
    await sql.end();
  }
}
