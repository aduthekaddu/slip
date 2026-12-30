// Locators and steps for the editor. The element IDs in src/pages/index.astro are the
// contract the browser script binds to, so the tests bind to the same ones.
import { expect, type Locator, type Page } from '@playwright/test';
import type { PublishFailure, PublishedShare, Visibility } from '../../src/lib/rules.ts';

export type PublishReply = { status: number; body: PublishedShare | PublishFailure };

export function noteBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Your note', exact: true });
}

export function slugBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Short URL', exact: true });
}

export async function openLinkSettings(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: /link settings/i });
  await expect(toggle).toBeEnabled();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(slugBox(page)).toBeVisible();
}

export async function openSignIn(page: Page): Promise<void> {
  await openLinkSettings(page);
  await page.locator('#account-signin').click();
}

export async function enterSlug(page: Page, value: string): Promise<void> {
  await openLinkSettings(page);
  await slugBox(page).fill(value);
}

export function publishButton(page: Page): Locator {
  return page.getByRole('button', { name: /^(Publish|Save now|Retry)$/ });
}

export function statusLine(page: Page): Locator {
  return page.locator('#status');
}

export function noteError(page: Page): Locator {
  return page.locator('#note-error');
}

export function slugHint(page: Page): Locator {
  return page.locator('#slug-hint');
}

export function alertLine(page: Page): Locator {
  return page.locator('#alert');
}

export function copyTextButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Copy text', exact: true });
}

export function accessRadio(page: Page, value: Visibility): Locator {
  return page.locator(`input[name="visibility"][value="${value}"]`);
}

// Choose through the visible label as a reader would.
export function accessOption(page: Page, value: Visibility): Locator {
  return page.locator(`label:has(input[name="visibility"][value="${value}"])`);
}

export async function chooseAccess(page: Page, value: Visibility): Promise<void> {
  await accessOption(page, value).click();
  await expect(accessRadio(page, value)).toBeChecked();
}

// Opens a page that holds the editor and waits for the stored draft to load.
export async function openComposer(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(statusLine(page)).not.toHaveAttribute('data-tone', 'busy');
}

export async function waitForSaved(page: Page): Promise<void> {
  await expect(statusLine(page)).toContainText(/saved on this device/i);
}

// Clicks Publish and returns the reply the server sent for it.
export async function publishAndWait(page: Page): Promise<PublishReply> {
  const waiting = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/publish');
  await publishButton(page).click();
  const response = await waiting;
  return { status: response.status(), body: (await response.json()) as PublishedShare | PublishFailure };
}

// Posts straight to the publish endpoint with the page's session, for the checks that must
// reach the server without the editor's own validation in front of them.
export async function apiPublish(page: Page, origin: string, body: unknown): Promise<PublishReply> {
  const response = await page.request.post(`${origin}/api/publish`, {
    headers: { origin, 'content-type': 'application/json' },
    data: body as Record<string, unknown>,
  });
  return { status: response.status(), body: (await response.json()) as PublishedShare | PublishFailure };
}

export function isPublished(body: unknown): body is PublishedShare {
  return typeof body === 'object' && body !== null && 'url' in body && typeof body.url === 'string';
}

export function failureCode(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'code' in body) return String((body as { code: unknown }).code);
  return 'none';
}

// Holds a real IndexedDB transaction on the draft store from `page` until `releaseDraftStore`,
// so another tab's draft writes queue behind it. Gives up after 15 s.
export async function holdDraftStore(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('slip');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('drafts', 'readwrite');
      const store = tx.objectStore('drafts');
      const until = Date.now() + 15000;
      let hold = true;
      window.addEventListener('release-draft', () => { hold = false; }, { once: true });
      function read() {
        store.count().onsuccess = () => {
          resolve();
          if (hold && Date.now() < until) read();
        };
      }
      read();
    };
  }));
}

export async function releaseDraftStore(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('release-draft')));
}
