import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { holdDraftStore, noteBox, openComposer, releaseDraftStore, waitForSaved } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

function marked(label: string): string {
  const text = `${label} slipmark-${randomBytes(9).toString('base64url')}`;
  recordSensitive('note', text);
  return text;
}

test('closing a tab right after typing keeps the last keystrokes', async ({ page, context }) => {
  expectation(
    'Text typed just before a tab closes, while the draft store is still busy, is back when the editor ' +
      'reopens, and it stays after another refresh.',
  );
  await openComposer(page);
  const older = marked('Older words');
  await noteBox(page).fill(older);
  await waitForSaved(page);

  const writer = await context.newPage();
  await openComposer(writer);
  await expect(noteBox(writer)).toHaveValue(older);

  // Keep the writer's own save from finishing before the tab closes.
  await holdDraftStore(page);
  const newer = `${older} ${marked('typed just before closing')}`;
  recordSensitive('note', newer);
  try {
    await noteBox(writer).fill(newer);
    await writer.close();
  } finally {
    await releaseDraftStore(page);
  }

  const reopened = await context.newPage();
  await openComposer(reopened);
  const kept = await noteBox(reopened).inputValue();
  observe(`The reopened editor kept the last keystrokes: ${kept === newer}`);
  expect(kept === newer, 'the reopened editor has the last keystrokes').toBe(true);
  await waitForSaved(reopened);
  await reopened.reload();
  await waitForSaved(reopened);
  expect(await noteBox(reopened).inputValue() === newer, 'the recovered text is saved for good').toBe(true);
  observe('The recovered text survived another refresh: true');
});
