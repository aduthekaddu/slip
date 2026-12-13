import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { authenticate, post, track } from '../support/shares.ts';
import { withDatabase } from '../support/db.ts';
import { noteBox, openComposer, publishAndWait } from '../support/composer.ts';
import type { seedLegacy } from '../support/upgrade.ts';

test('read and replay the original plain records after upgrade', async ({ page, baseURL }) => {
  expectation('Both original addresses and the v1 browser pending snapshot work after two upgrade invocations.');
  const fixture = JSON.parse(process.env.SLIP_UPGRADE_FIXTURE!) as Awaited<ReturnType<typeof seedLegacy>>;
  const { owner, token, pending, email, publicSlug, publicSource, latest, editId } = fixture;
  const url = baseURL + '/l/' + token;
  track(url);
  for (const value of [pending.source, latest, publicSource]) recordSensitive('source', value);
  for (const [address, source] of [
    [url, latest],
    [url + '/v/1', pending.source],
    [baseURL + '/share/' + publicSlug, publicSource],
  ] as const) {
    const r = await page.request.get(address + '/raw');
    expect((await r.text()) === source).toBe(true);
  }
  const versions = await withDatabase(
    (sql) => sql`select v.* from slip.versions v join slip.shares s on s.id=v.share_id where s.owner_id=${owner}`,
  );
  expect(versions).toHaveLength(3);
  expect(versions.every((v) => v.format === 'plain')).toBe(true);
  await openComposer(page);
  await page.evaluate(async (request) => {
    const { requestId, ...payload } = request;
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open('slip', 1);
      r.onsuccess = () => resolve(r.result);
    });
    const tx = db.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put({
      key: 'new',
      source: payload.source,
      slug: payload.slug,
      visibility: 'link',
      base: null,
      savedAt: Date.now(),
      pending: { requestId, payload },
    });
    await new Promise((resolve) => {
      tx.oncomplete = resolve;
    });
    db.close();
  }, pending);
  await page.goto('/my-shares');
  await authenticate(page, email);
  await openComposer(page);
  await expect(noteBox(page)).toHaveValue(pending.source);
  page.once('dialog', (dialog) => dialog.accept());
  const { body } = await publishAndWait(page);
  if (!('url' in body)) throw Error('Missing original receipt');
  expect(body.url === url && body.replayed && body.version === 1).toBe(true);
  const { shareId } = body;
  expect((await post(page, { kind: 'edit', shareId, base: 1, source: latest, requestId: editId })).url === url).toBe(
    true,
  );
  const count = () =>
    withDatabase(async (sql) =>
      Number((await sql`select count(*) n from slip.publish_events where owner_id=${owner}`)[0]!.n),
    );
  expect(await count()).toBe(3);
  const [storage] = await withDatabase(
    (sql) => sql`
    select count(*) filter(where r.sealed_token is not null)::int as old_copies,
      count(distinct l.id) filter(where l.sealed_token is not null)::int as links,
      count(distinct c.claim_key)::int as claims
    from slip.publish_receipts r join slip.shares s on s.id=r.share_id
      join slip.slug_reservations c on c.slug=s.slug left join slip.links l on l.id=r.link_id
    where s.owner_id=${owner}`,
  );
  expect(storage).toEqual({ old_copies: 0, links: 1, claims: 2 });
  await post(page, { kind: 'edit', shareId, base: 2, format: 'markdown', source: latest, requestId: randomUUID() });
  await post(page, { kind: 'restore', shareId, base: 3, fromVersion: 1, requestId: randomUUID() });
  expect(await count()).toBe(5);
  await post(page, { shareId, action: 'replace-link', policyRevision: 0 }, 'shares/access');
  await post(
    page,
    { shareId, action: 'delete', base: 4, confirmSlug: pending.slug, policyRevision: 1 },
    'shares/access',
  );
  await post(page, pending, 'publish', 404);
  observe('Three legacy sources matched, two replays recovered one link, quota 3 to 5, replaced then deleted');
});
