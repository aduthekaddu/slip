import { expect, test } from '@playwright/test';
import { copyTextButton, noteBox, openComposer, publishButton, statusLine, waitForSaved } from '../support/composer.ts';
import { expectation, observe, recordSensitive } from '../support/report.ts';

for (const width of [1366, 375]) {
  test(`typing, selection and long paste at ${width}px`, async ({ browser }) => {
    expectation('The first keystroke sticks. Native paste, selection and autosave leave the writing area and page stable.');
    const mobile = width === 375;
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 812 : 850 },
      hasTouch: mobile, isMobile: mobile, reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    try {
      const page = await context.newPage();
      await openComposer(page);
      const note = noteBox(page);
      if (mobile) {
        await expect(note, 'no automatic keyboard on touch devices').not.toBeFocused();
        await note.tap();
      }
      await expect(note).toBeFocused();
      const frame = () => note.evaluate((el: HTMLTextAreaElement) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height, scroll: window.scrollY };
      });
      const blank = await frame();
      await page.keyboard.press('W');
      expect(await note.inputValue() === 'W', 'first character accepted').toBe(true);
      await page.keyboard.type('alk');
      const paragraphs = '\n\nWe followed the river to the last bridge. The path was quiet on the way back.'.repeat(140);
      const text = 'Walk' + paragraphs;
      recordSensitive('note', text);
      await page.evaluate((s) => navigator.clipboard.writeText(s), paragraphs);
      await page.keyboard.press('Control+v');
      expect(await note.inputValue() === text, 'paste preserves all paragraphs').toBe(true);
      await page.keyboard.press('Shift+ArrowLeft');
      await waitForSaved(page);
      const position = await note.evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd, e.scrollTop]);
      expect(position.slice(0, 2), 'the last character stays selected through save').toEqual([text.length - 1, text.length]);
      expect(position[2], 'the editor scrolls to the paste').toBeGreaterThan(0);
      const saved = await frame();
      observe(`${width}px, ${text.length} characters, editor height changed by ${saved.height - blank.height}px after saving`);
      expect(saved, 'typing and save feedback must not resize the editor or move the page').toEqual(blank);
      await expect(publishButton(page)).toBeInViewport();
      await page.keyboard.type('!');
      const edited = text.slice(0, -1) + '!';
      expect(await note.inputValue() === edited, 'replace just the selection').toBe(true);
      await page.keyboard.press('Control+Home');
      await waitForSaved(page);
      expect(await note.evaluate((e: HTMLTextAreaElement) => e.selectionEnd)).toBe(0);
      expect(await note.evaluate((e: HTMLTextAreaElement) => e.scrollTop)).toBe(0);
      await page.reload();
      await waitForSaved(page);
      expect(await note.inputValue() === edited, 'exact edited draft restored').toBe(true);
      if (!mobile) {
        await expect(note).toBeFocused();
        expect(await note.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(edited.length);
      }
      await copyTextButton(page).click();
      expect(await page.evaluate(() => navigator.clipboard.readText()) === edited, 'copy matches the whole draft').toBe(true);
      observe('Selection, replacement, scroll to start, reload and clipboard matched');
    } finally {
      await context.close();
    }
  });
}

test('early typing during recovery keeps both texts and the chosen focus', async ({ page, context }) => {
  expectation('While another tab holds the draft store, keep typed input, then restore the old text before it without stealing focus.');
  await openComposer(page);
  const saved = 'At the bend';
  const early = ' on Sunday';
  recordSensitive('note', saved);
  recordSensitive('note', early);
  await noteBox(page).fill(saved);
  await waitForSaved(page);

  // Hold a real IndexedDB transaction open until the second tab has received its keystrokes.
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
  const other = await context.newPage();
  try {
    await other.goto('/');
    await expect(statusLine(other)).toHaveAttribute('data-tone', 'busy');
    await expect(publishButton(other), 'never publish before recovery').toBeDisabled({ timeout: 2000 });
    await expect(noteBox(other)).toBeFocused();
    await other.keyboard.type(early);
    expect(await noteBox(other).inputValue() === early, 'typing is accepted immediately').toBe(true);
    await other.keyboard.press('Shift+ArrowLeft');
    await other.keyboard.press('Shift+Tab');
    await expect(copyTextButton(other)).toBeFocused();
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('release-draft')));
  }
  await waitForSaved(other);
  await expect(copyTextButton(other)).toBeFocused();
  expect(await noteBox(other).inputValue() === saved + early, 'recovery kept both texts').toBe(true);
  const range = await noteBox(other).evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd]);
  expect(range).toEqual([saved.length + early.length - 1, saved.length + early.length]);
  await other.reload();
  await waitForSaved(other);
  expect(await noteBox(other).inputValue() === saved + early, 'combined text is durable').toBe(true);
  observe('Typing before recovery, selection offset, focus and combined draft after refresh all matched');
});

test('continuous typing makes progress before the first pause', async ({ page, context }) => {
  expectation('A second tab can recover recent text even when the writer has not paused between keystrokes.');
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await openComposer(page);
  await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
  const sentence = 'The ferry turned back just as the wind changed.';
  recordSensitive('note', sentence);
  for (const letter of sentence) {
    await page.keyboard.type(letter);
    await page.clock.fastForward(100);
  }

  // The first tab's clock stays paused, so opening another tab cannot run
  // its trailing debounce. Only a real intermediate save will be visible.
  const reader = await context.newPage();
  await openComposer(reader);
  const checkpoint = await noteBox(reader).inputValue();
  observe(`Recovered ${checkpoint.length} of ${sentence.length} characters during uninterrupted typing`);
  expect(checkpoint.length, 'recover more than half the note without an idle pause').toBeGreaterThan(sentence.length / 2);
  expect(sentence.startsWith(checkpoint)).toBe(true);
  await page.clock.fastForward(500);
  await waitForSaved(page);
  await reader.reload();
  await waitForSaved(reader);
  expect(await noteBox(reader).inputValue() === sentence, 'the last save includes the final keystroke').toBe(true);
});
