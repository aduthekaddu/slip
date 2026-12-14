import { randomUUID } from 'node:crypto';
import { expect, type Page, type APIResponse } from '@playwright/test';
import { signInLink } from './inbox.ts';
import { runner } from './env.ts';
import { observe, recordSensitive } from './report.ts';

export function secret(value = randomUUID() as string) {
  recordSensitive('source', value);
  return value;
}

export function privacy(response: Pick<APIResponse, 'headers'>) {
  const headers = response.headers();
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-robots-tag']).toBe('noindex, nofollow');
  expect(!headers.location).toBe(true);
}

export async function post(page: Page, data: object, path = 'publish', status = 200) {
  const r = await page.request.post('/api/' + path, { data, headers: { origin: runner.baseUrl }, maxRedirects: 0 });
  const result = await r.json();
  if (result.url) track(result.url);
  expect(r.status(), path + ' ' + (result.code ?? 'success')).toBe(status);
  privacy(r);
  return result;
}

export function track(url: string) {
  recordSensitive('share link', url);
  if (new URL(url).pathname.startsWith('/l/')) recordSensitive('token', new URL(url).pathname.split('/')[2]!);
}

// First page is the owner. Each matrix pass includes fresh requests from every session.
export async function matrix(
  pages: Page[],
  slug: string,
  link: string,
  mode: 'public' | 'link' | 'off' | 'retired',
  latest: string,
  first = latest,
) {
  for (const [i, page] of pages.entries()) {
    const missing = await page.request.get('/share/unused-' + randomUUID(), { maxRedirects: 0 });
    privacy(missing);
    expect(missing.status()).toBe(404);
    const generic = await missing.text();
    for (const token of [false, true]) {
      const url = token ? link : '/share/' + slug;
      const allowed = token
        ? mode === 'link'
        : mode === 'public' || ((mode === 'link' || mode === 'retired') && i === 0);
      for (const pin of ['', '/v/1'])
        for (const raw of ['', '/raw'])
          for (const method of ['GET', 'HEAD']) {
            const r = await page.request.fetch(url + pin + raw, { method, maxRedirects: 0 });
            expect(r.status(), [mode, i, token, pin, raw, method].join(' ')).toBe(allowed ? 200 : 404);
            privacy(r);
            const body = await r.text();
            if (method === 'HEAD' || (!allowed && raw)) expect(body.length).toBe(0);
            else if (!allowed) expect(body === generic).toBe(true);
            else if (raw) {
              expect(r.headers()['content-type']).toBe('text/plain; charset=utf-8');
              expect(r.headers()['x-content-type-options']).toBe('nosniff');
              expect(body === (pin ? first : latest)).toBe(true);
            } else {
              expect(body.includes(pin ? first : latest)).toBe(true);
              if (token) expect(body.includes(new URL(link).pathname.slice(3))).toBe(false);
            }
          }
    }
  }
  observe(mode + ' policy checked on ' + pages.length * 16 + ' GET/HEAD responses');
}

export async function authenticate(page: Page, email: string, previous = 0) {
  page.on('request', (r) => {
    const code = new URL(r.url()).searchParams.get('code');
    if (code) recordSensitive('sign-in link', code);
  });
  await page.getByLabel('Email', { exact: true }).fill(email);
  // Local Auth imposes a one-second resend interval.
  if (previous) await page.waitForTimeout(1050);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByText('Check your inbox', { exact: false }).first()).toBeVisible();
  await page.goto(await signInLink(email, previous));
  for (const cookie of await page.context().cookies()) recordSensitive('cookie', cookie.value);
}

export const markdown = (page: Page) => page.getByRole('checkbox', { name: 'Render as Markdown' });

export async function twoVersions(page: Page, visibility = 'link') {
  const slug = randomUUID(),
    first = secret(),
    latest = secret();
  const create = { kind: 'create', visibility, slug, format: 'markdown', source: first, requestId: randomUUID() };
  const { shareId, url } = await post(page, create);
  const edit = { kind: 'edit', shareId, base: 1, source: latest, format: 'plain', requestId: randomUUID() };
  await post(page, edit);
  const restore = { kind: 'restore', shareId, base: 2, fromVersion: 1, requestId: randomUUID() };
  return { slug, first, latest, shareId, url, create, edit, restore, path: '/my-shares/' + slug + '?version=1' };
}

// A document replacement discards Chromium's response body. Retain the real
// server response before letting navigation proceed, without changing the reply.
export async function capture(page: Page, path: string) {
  const pending = Promise.withResolvers<APIResponse>();
  await page.route(
    '**/api/' + path,
    async (route) => {
      try {
        const response = await route.fetch({ maxRedirects: 0 });
        pending.resolve(response);
        await route.fulfill({ response });
      } catch (error) {
        pending.reject(error);
      }
    },
    { times: 1 },
  );
  return pending;
}

export async function change(page: Page, name: string) {
  const pending = await capture(page, 'shares/access');
  await page.getByRole('button', { name, exact: true }).click();
  const response = await pending.promise;
  privacy(response);
  expect(response.status()).toBe(200);
  const body = await response.json();
  if (body.url) track(body.url);
  if (name !== 'Confirm delete')
    await expect(page.locator('[data-revision]')).toHaveAttribute('data-revision', String(body.policyRevision));
  if (body.url && ['Make link-only', 'Reopen', 'Replace link'].includes(name)) {
    await expect.poll(async () => (await page.locator('#share-url').inputValue()) === body.url).toBe(true);
  }
  return body;
}
