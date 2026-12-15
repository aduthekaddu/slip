import { test, expect, type Browser, type BrowserContext } from '@playwright/test';
import { expectation, observe } from './report.ts';
import { attach, publishImage } from './screens.ts';
import { signIn } from './session.ts';
import { change, secret, privacy, post, capture } from './shares.ts';
import { unlock } from './unlock.ts';
import { chooseAccess, openComposer } from './composer.ts';
import { withDatabase } from './db.ts';
import { uniqueEmail, signInLink } from './inbox.ts';
import { randomUUID } from 'node:crypto';

export async function accessMatrix({ context, browser }: { context: BrowserContext; browser: Browser }) {
  test.setTimeout(360000);
  expectation(
    'Repeat GET and HEAD in unchanged sessions across private, link, password, public, revoked and deleted states.',
  );
  const { page } = await signIn(context, 'matrix');
  const invited = await signIn(await browser.newContext(), 'invited');
  const other = await signIn(await browser.newContext(), 'other');
  const guest = await browser.newPage(),
    fresh = await browser.newPage();
  const pages = [page, invited.page, other.page, guest, fresh];
  const { source, label, bytes } = await attach(page);
  await chooseAccess(page, 'link');
  const { url, slug, shareId } = await publishImage(page);
  const short = '/share/' + slug,
    history = '/my-shares/' + slug;
  await page.goto(url);
  const suffix = '/v/1/images/' + (await page.locator('#reader-note img').getAttribute('src'))!.split('/').pop();
  await openComposer(page, short + '/edit');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const latest = await attach(page, 'orange');
  await publishImage(page);
  await page.goto(url);
  const latestSuffix =
    '/v/2/images/' + (await page.locator('#reader-note img').getAttribute('src'))!.split('/').pop();
  await page.goto(history);
  const generic = await Promise.all(
    pages.map(async (p) => (await p.request.get('/share/' + randomUUID())).text()),
  );
  let checks = 0;
  async function matrix(
    link: string,
    allowed: number[],
    token: 'open' | 'off' | 'locked' | 'unlocked',
    deleted = false,
  ) {
    for (const [index, p] of pages.entries()) {
      for (const prefix of [short, link]) {
        const ok =
          prefix === short ? allowed.includes(index) : token === 'open' || (token === 'unlocked' && index === 3);
        for (const end of ['', '/v/1', '/v/2', '/raw', '/v/1/raw', '/v/2/raw', suffix, latestSuffix]) {
          const challenge =
            prefix === link &&
            !ok &&
            (token === 'locked' || token === 'unlocked') &&
            ['', '/v/1', '/v/2'].includes(end);
          for (const method of ['GET', 'HEAD']) {
            const r = await p.request.fetch(prefix + end, { method, maxRedirects: 0 });
            privacy(r);
            expect(r.status()).toBe(ok || challenge ? 200 : 404);
            const body = await r.body();
            const selected = end.startsWith('/v/1') ? { source, bytes, label } : latest;
            if (ok && end.includes('/images/')) {
              expect(r.headers()['content-type']).toBe('image/png');
              expect(r.headers()['x-content-type-options']).toBe('nosniff');
              expect(Number(r.headers()['content-length'])).toBe(selected.bytes.length);
            }
            if (method === 'HEAD') expect(body.length).toBe(0);
            else if (end.includes('/images/')) expect(ok ? body.equals(selected.bytes) : !body.length).toBe(true);
            else if (end.endsWith('raw'))
              expect(ok ? body.toString() === selected.source : !body.length).toBe(true);
            else if (challenge)
              expect(
                body.includes('Enter password') && !body.includes(label) && !body.includes(latest.label),
              ).toBe(true);
            else expect(ok ? body.includes(selected.label) : body.toString() === generic[index]).toBe(true);
            checks++;
          }
        }
      }
      for (const wrong of ['/v/3', '/v/3/raw', latestSuffix.replace('/v/2/', '/v/1/')]) {
        const reply = await p.request.get(link + wrong, { maxRedirects: 0 });
        privacy(reply);
        expect(reply.status()).toBe(404);
      }
      const preview = await p.request.get(history + suffix);
      expect(preview.status()).toBe(!deleted && index === 0 ? 200 : 404);
      if (index !== 0) {
        expect((await p.request.get(history)).status()).toBe(404);
        const denied = index < 3 ? 404 : 401;
        await post(p, { shareId }, 'shares/link', denied);
        await post(p, { shareId, action: 'revoke', policyRevision: 0 }, 'shares/access', denied);
        await post(
          p,
          { shareId, base: 2, kind: 'restore', fromVersion: 1, requestId: randomUUID() },
          'publish',
          denied,
        );
        expect((await p.request.get(short + '/edit')).status()).toBe(404);
      }
    }
  }
  await matrix(url, [0], 'open');
  await change(page, 'Make private');
  await matrix(url, [0], 'off');
  await page.getByLabel('Invite by email').fill(invited.email);
  await change(page, 'Invite');
  const pending = uniqueEmail('waiting');
  await page.getByLabel('Invite by email').fill(pending);
  await change(page, 'Invite');
  await fresh.goto(short);
  await fresh.locator('#account-signin').click();
  await fresh.fill('#email', pending);
  await fresh.getByRole('button', { name: 'Send sign-in link' }).click();
  await signInLink(pending);
  await matrix(url, [0, 1], 'off');
  await invited.page.goto(short);
  const removal = await capture(page, 'shares/access');
  await page.locator('.row').filter({ hasText: invited.email }).getByRole('button', { name: 'Remove' }).click();
  expect((await removal.promise).status()).toBe(200);
  await expect(page.getByText(invited.email, { exact: true })).toHaveCount(0);
  await invited.page.locator('#copy-note').click();
  await expect(invited.page.locator('#announce')).toContainText('Couldn’t load');
  await matrix(url, [0], 'off');
  const freshLink = (await change(page, 'Make link-only')).url;
  const password = secret();
  await page.getByLabel('Link password').fill(password);
  await change(page, 'Set password');
  await matrix(freshLink, [0], 'locked');
  await unlock(guest, freshLink, password);
  await matrix(freshLink, [0], 'unlocked');
  const rotated = (await change(page, 'Replace link')).url;
  await matrix(freshLink, [0], 'off');
  await matrix(rotated, [0], 'locked');
  await page.getByLabel('Expiry', { exact: true }).fill('2036-06-01T15:00');
  await change(page, 'Set expiry');
  try {
    await withDatabase((sql) =>
      sql.unsafe(
        "create or replace function slip.policy_now() returns timestamptz language sql stable as $$select '2036-06-01 15:00:00+00'::timestamptz$$",
      ),
    );
    await matrix(rotated, [], 'off');
  } finally {
    await withDatabase((sql) =>
      sql.unsafe(
        'create or replace function slip.policy_now() returns timestamptz language sql stable as $$select statement_timestamp()$$',
      ),
    );
  }
  await change(page, 'Clear expiry');
  await matrix(rotated, [0], 'locked');
  await change(page, 'Revoke');
  await matrix(rotated, [], 'off');
  const reopened = (await change(page, 'Reopen')).url;
  await matrix(reopened, [0], 'locked');
  await change(page, 'Make public');
  await matrix(reopened, [0, 1, 2, 3, 4], 'off');
  await page.click('#delete');
  await change(page, 'Confirm delete');
  await matrix(reopened, [], 'off', true);
  observe(checks + ' GET/HEAD responses matched, plus owner preview and link management checks.');
}
