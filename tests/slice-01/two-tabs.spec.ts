import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { noteBox, openComposer, statusLine, waitForSaved } from '../support/composer.ts';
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

test('typing in two tabs at once keeps each tab’s words', async ({ page, context }) => {
  expectation(
    'When both tabs change the draft before either sees the other’s change, neither tab silently replaces its ' +
      'own text with the other’s. Each keeps its words and says the draft also changed in another tab.',
  );
  await openComposer(page);
  const second = await context.newPage();
  await openComposer(second);

  const mine = marked('Words typed in the first tab');
  const theirs = marked('Other words typed at the same time in the second tab');
  await Promise.all([
    noteBox(page).pressSequentially(mine, { delay: 25 }),
    noteBox(second).pressSequentially(theirs, { delay: 25 }),
  ]);

  const conflict = /also changed in another tab/i;
  await expect(statusLine(page), 'the first tab says the draft changed elsewhere').toContainText(conflict);
  await expect(statusLine(second), 'the second tab says the draft changed elsewhere').toContainText(conflict);
  const firstKept = (await noteBox(page).inputValue()).includes(mine);
  const secondKept = (await noteBox(second).inputValue()).includes(theirs);
  observe(`The first tab kept its words: ${firstKept}`);
  observe(`The second tab kept its words: ${secondKept}`);
  expect(firstKept, 'the first tab keeps its own words').toBe(true);
  expect(secondKept, 'the second tab keeps its own words').toBe(true);
});
