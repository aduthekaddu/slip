import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { noteBox, openComposer, waitForSaved } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('two open tabs show the same draft', async ({ page, context }) => {
  expectation('Typing in one tab updates the same draft in another open tab without a refresh, in both directions.');
  await openComposer(page);
  const second = await context.newPage();
  await openComposer(second);

  const first = marked('Typed in the first tab');
  await noteBox(page).fill(first);
  await waitForSaved(page);
  await expect(noteBox(second), 'the idle tab shows the newer draft').toHaveValue(first);
  observe('The second tab picked up the first tab’s typing: true');

  const both = `${first} ${marked('finished in the second tab')}`;
  recordSensitive('note', both);
  await noteBox(second).fill(both);
  await waitForSaved(second);
  await expect(noteBox(page), 'the first tab shows the second tab’s typing').toHaveValue(both);
  observe('The first tab picked up the second tab’s typing: true');

  await page.reload();
  await waitForSaved(page);
  expect(await noteBox(page).inputValue() === both, 'the shared draft survives a refresh').toBe(true);
});
