import { test, expect } from '@playwright/test';
import { expectation, observe } from '../support/report.ts';
import { fixture, pick, upload, alt } from '../support/screens.ts';
import { signIn } from '../support/session.ts';
import { randomUUID } from 'node:crypto';
test('size, decoded format, pixel, count and upload rate limits', async ({ context }) => {
  expectation(
    'Reject excessive size, pixels, wrong type and count, accept the boundaries and enforce an account quota.',
  );
  const { page } = await signIn(context, 'limits');
  const png = await fixture();
  const padded = (size: number) => ({
    ...png,
    buffer: Buffer.concat([png.buffer, Buffer.alloc(size - png.buffer.length)]),
  });
  await pick(page, Promise.resolve(padded(5242881)));
  await expect(page.getByText(/5 MiB/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await upload(page, padded(5242881), {}, 422);
  await upload(page, padded(5242880));
  await upload(page, { ...png, mimeType: 'image/jpeg' }, {}, 422);
  await upload(page, await fixture('red', 5000, 4001), {}, 422);
  await upload(page, await fixture('red', 5000, 4000, 'jpeg'));
  const requestId = randomUUID();
  for (let i = 0; i < 9; i++) {
    const file = await fixture('red', 50, 20, i % 2 ? 'webp' : 'png');
    await pick(page, Promise.resolve(file));
    await expect(alt(page)).toHaveCount(i + 1);
    await upload(page, file, { requestId }, i === 8 ? 422 : 200);
  }
  await expect(page.getByText(/eight screenshots/i).first()).toBeVisible();
  await upload(page, png, {}, 429);
  observe(
    '5 MiB and 20 million pixels accepted, larger fixtures and mismatched media rejected. Ninth item retained for correction, next attempt throttled.',
  );
});
