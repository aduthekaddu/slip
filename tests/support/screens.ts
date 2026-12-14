import { expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createHash, randomUUID } from 'node:crypto';
import { noteBox, openLinkSettings, publishAndWait, isPublished, waitForSaved } from './composer.ts';
import { track, secret, privacy } from './shares.ts';
import { runner } from './env.ts';
import { recordSensitive } from './report.ts';

export async function fixture(color = 'teal', width = 40, height = 25, type: 'png' | 'jpeg' | 'webp' = 'png') {
  const buffer = await sharp({ create: { width, height, channels: 3, background: color } })
    .toFormat(type)
    .toBuffer();
  return { buffer, mimeType: 'image/' + type, name: 'image.' + type };
}
export async function paddedPng(size: number) {
  const png = await fixture();
  return { ...png, buffer: Buffer.concat([png.buffer, Buffer.alloc(size - png.buffer.length)]) };
}

export const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
export const alt = (page: Page) => page.getByLabel('Alt text', { exact: true });
export async function pick(page: Page, file = fixture()) {
  await openLinkSettings(page);
  const picker = page.getByLabel('Add screenshot', { exact: true });
  await expect(picker).toBeAttached({ timeout: 2000 });
  await picker.setInputFiles(await file);
}
export async function attach(page: Page, color = 'teal', prose = secret()) {
  await noteBox(page).fill(prose);
  await pick(page, fixture(color));
  const label = secret();
  await alt(page).fill(label);
  await waitForSaved(page);
  const source = await noteBox(page).inputValue();
  recordSensitive('source', source);
  expect(source === prose + '![' + label + '](slip:1)').toBe(true);
  return { source, label, bytes: (await fixture(color)).buffer };
}
export async function publishImage(page: Page) {
  const { body, status } = await publishAndWait(page);
  expect(status).toBe(200);
  if (!isPublished(body)) throw Error('Expected a reader URL');
  track(body.url);
  await expect(page.locator('#issued')).toBeVisible();
  return body;
}
export async function upload(
  page: Page,
  item: Awaited<ReturnType<typeof fixture>>,
  fields: Record<string, string> = {},
  status = 200,
) {
  const expectedAccount = (await page.locator('#ticket').getAttribute('data-account')) ?? '';
  const fileId = randomUUID(),
    requestId = randomUUID(),
    digest = hash(item.buffer);
  const data = { expectedAccount, fileId, requestId, digest, ...fields };
  const response = await page.request.post('/api/shares/uploads', {
    headers: { origin: runner.baseUrl },
    multipart: { ...data, file: item },
    maxRedirects: 0,
  });
  privacy(response);
  expect(response.status()).toBe(status);
  return data;
}
