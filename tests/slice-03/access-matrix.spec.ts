import { test, expect, type Page } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { attach, publishImage } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { change, secret, privacy, post } from '../support/shares.ts';
import { unlock } from '../support/unlock.ts';
import { randomUUID } from 'node:crypto';
test('the same policy gates HTML, raw text, pins, owner previews and screenshots', async ({
  context,
  browser,
}) => {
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
  const { url, slug, shareId } = await publishImage(page);
  const short = '/share/' + slug,
    history = '/my-shares/' + slug;
  await page.goto(url);
  const suffix = '/v/1/images/' + (await page.locator('#reader-note img').getAttribute('src'))!.split('/').pop();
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
        for (const end of ['', '/v/1', '/raw', '/v/1/raw', suffix]) {
          const challenge =
            prefix === link && !ok && (token === 'locked' || token === 'unlocked') && ['', '/v/1'].includes(end);
          for (const method of ['GET', 'HEAD']) {
            const r = await p.request.fetch(prefix + end, { method, maxRedirects: 0 });
            privacy(r);
            expect(r.status()).toBe(ok || challenge ? 200 : 404);
            const body = await r.body();
            if (method === 'HEAD') expect(body.length).toBe(0);
            else if (end === suffix) expect(ok ? body.equals(bytes) : !body.length).toBe(true);
            else if (end.endsWith('raw')) expect(ok ? body.toString() === source : !body.length).toBe(true);
            else if (challenge) expect(body.includes('Enter password') && !body.includes(label)).toBe(true);
            else expect(ok ? body.includes(label) : body.toString() === generic[index]).toBe(true);
            checks++;
          }
        }
      }
      const preview = await p.request.get(history + suffix);
      expect(preview.status()).toBe(!deleted && index === 0 ? 200 : 404);
      if (index !== 0) {
        expect((await p.request.get(history)).status()).toBe(404);
        await post(p, { shareId }, 'shares/link', index < 3 ? 404 : 401);
      }
    }
  }
  await matrix(url, [0], 'open');
  await change(page, 'Make private');
  await matrix(url, [0], 'off');
  await page.getByLabel('Invite by email').fill(invited.email);
  await change(page, 'Invite');
  await matrix(url, [0, 1], 'off');
  await invited.page.goto(short);
  await change(page, 'Remove');
  await matrix(url, [0], 'off');
  const freshLink = (await change(page, 'Make link-only')).url;
  const password = secret();
  await page.getByLabel('Link password').fill(password);
  await change(page, 'Set password');
  await matrix(freshLink, [0], 'locked');
  await unlock(guest, freshLink, password);
  await matrix(freshLink, [0], 'unlocked');
  await change(page, 'Revoke');
  await matrix(freshLink, [], 'off');
  const reopened = (await change(page, 'Reopen')).url;
  await matrix(reopened, [0], 'locked');
  await change(page, 'Make public');
  await matrix(reopened, [0, 1, 2, 3, 4], 'off');
  await page.click('#delete');
  await change(page, 'Confirm delete');
  await matrix(reopened, [], 'off', true);
  observe(checks + ' GET/HEAD responses matched, plus owner preview and link management checks.');
});
