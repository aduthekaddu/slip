import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { withDatabase } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { receiver } from '../support/receiver.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';
import { signIn } from '../support/session.ts';
import { change, post, privacy, twoVersions } from '../support/shares.ts';
import { cleanup } from '../support/worker.ts';

async function openForm(guest: Page, pin: string) {
  await guest.goto(pin);
  await guest.getByText('Report', { exact: true }).click();
  await expect(guest.getByRole('button', { name: 'Confirm report' })).toBeVisible();
  const requestId = await guest.locator('input[name=requestId]').inputValue();
  recordSensitive('receipt', requestId);
  return (address = pin) => guest.request.post(address + '/report', {
    headers: { origin: runner.baseUrl }, form: { requestId }, maxRedirects: 0,
  });
}

function reportCount(shareId: string) {
  return withDatabase(async sql =>
    (await sql`select count(*)::int as n from slip.reports where share_id=${shareId}`)[0]!.n,
  );
}

test('current access controls open forms and existing receipts until cleanup removes the report', async ({ browser, context }) => {
  expectation('Missing and ineligible versions return the same 404 on GET and POST. Cleanup leaves only the slug claim.');
  const { page } = await signIn(context, 'queue-access');
  const { url, slug, shareId, path, first, latest } = await twoVersions(page, 'public');
  recordSensitive('slug', slug);
  await receiver({ reset: true });
  await page.goto(path);
  const guest = await browser.newPage();
  const pin = url + '/v/1';
  const receipt = pin + '/report';
  await openForm(guest, pin);
  await guest.getByRole('button', { name: 'Confirm report' }).click();
  await expect(guest.getByRole('heading', { name: 'Report received' })).toBeVisible();
  expect(await reportCount(shareId)).toBe(1);

  let generic: string | undefined;
  async function denied(response: APIResponse) {
    expect(response.status()).toBe(404);
    privacy(response);
    const text = await response.text();
    generic ??= text;
    expect(text === generic && ![slug, first, latest, 'Report received'].some(value => text.includes(value))).toBe(true);
  }
  const submit = await openForm(guest, pin);
  for (const missing of ['/share/' + randomUUID() + '/v/1', url + '/v/3']) {
    await denied(await submit(missing));
    await denied(await guest.request.get(missing + '/report', { maxRedirects: 0 }));
  }
  expect(await reportCount(shareId)).toBe(1);
  for (const [action, undo] of [
    ['Make private', 'Make public'],
    ['Make link-only', 'Make public'],
    ['Set expiry', 'Clear expiry'],
    ['Revoke', 'Reopen'],
    ['Confirm delete', null],
  ] as const) {
    const live = await guest.request.get(receipt, { maxRedirects: 0 });
    expect(live.status()).toBe(200);
    expect((await live.text()).includes('Report received')).toBe(true);
    const confirm = await openForm(guest, pin);
    if (action === 'Set expiry') await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
    if (action === 'Confirm delete') await page.click('#delete');
    await change(page, action);
    if (action === 'Set expiry') {
      await withDatabase(sql => sql`update slip.shares set expires_at=slip.policy_now() where id=${shareId}`);
    }
    await denied(await guest.request.get(receipt, { maxRedirects: 0 }));
    await denied(await confirm());
    expect(await reportCount(shareId)).toBe(1);
    if (undo) await change(page, undo);
  }
  observe('Missing share and version, private, link-only, expired, revoked and deleted gave matching 404s. One report remained.');
  for (let i = 0; i < 2; i++) {
    await cleanup();
    const [rows] = await withDatabase(sql => sql`select
      (select count(*)::int from slip.slug_reservations where slug=${slug}) as claims,
      (select count(*)::int from slip.shares where id=${shareId}) as shares,
      (select count(*)::int from slip.links where share_id=${shareId}) as links,
      (select count(*)::int from slip.publish_receipts where share_id=${shareId}) as publishes,
      (select count(*)::int from slip.versions where share_id=${shareId}) as versions,
      (select count(*)::int from slip.reports where share_id=${shareId}) as reports`);
    expect(rows).toEqual({ claims: 1, shares: 0, links: 0, publishes: 0, versions: 0, reports: 0 });
  }
  await denied(await guest.request.get(receipt, { maxRedirects: 0 }));
  expect(await receiver()).toEqual({ attempts: 0, received: 0, invalid: 0 });
  observe('Each cleanup left one slug claim and no share, links, versions, publish receipts or reports. No outbound requests.');
});

for (const first of ['revoke', 'confirm']) {
  test(first + ' takes the share lock first when revocation overlaps confirmation', async ({ browser, context }) => {
    expectation('Only a confirmation that locks the public share first commits. Revocation always hides the receipt.');
    const { page } = await signIn(context, 'queue-race');
    const { url, slug, shareId } = await twoVersions(page, 'public');
    recordSensitive('slug', slug);
    await receiver({ reset: true });
    const guest = await browser.newPage();
    const pin = url + '/v/1';
    const submit = await openForm(guest, pin);
    const confirm = async () => {
      const response = await submit();
      expect(response.status()).toBe(first === 'confirm' ? 303 : 404);
      if (first === 'revoke') privacy(response);
    };
    const revoke = () => post(page, { action: 'revoke', shareId, policyRevision: 0 }, 'shares/access');
    const pending: Promise<unknown>[] = [];
    try {
      await withDatabase(sql => sql.begin(async tx => {
        await tx`select id from slip.shares where id=${shareId} for update`;
        for (const start of first === 'confirm' ? [confirm, revoke] : [revoke, confirm]) {
          pending.push(start());
          await expect.poll(() => withDatabase(async watcher => {
            const [row] = await watcher`select count(*)::int as n from pg_stat_activity a
              where datname=current_database() and wait_event_type='Lock'
                and exists (select from pg_locks l where l.pid=a.pid and l.relation='slip.shares'::regclass)`;
            return row!.n;
          })).toBe(pending.length);
        }
      }));
      await Promise.all(pending);
    } finally {
      await Promise.allSettled(pending);
    }
    const rows = await reportCount(shareId);
    expect(rows).toBe(first === 'confirm' ? 1 : 0);
    const receipt = await guest.request.get(pin + '/report', { maxRedirects: 0 });
    expect(receipt.status()).toBe(404);
    privacy(receipt);
    expect(await receiver()).toEqual({ attempts: 0, received: 0, invalid: 0 });
    observe('Both requests waited on the share. First action was ' + first + '. Committed reports ' + rows + '. Receipt GET 404.');
  });
}
