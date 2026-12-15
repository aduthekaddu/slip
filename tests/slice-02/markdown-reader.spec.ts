import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { noteBox, openComposer, openLinkSettings, publishButton } from '../support/composer.ts';
import { expectation, observe } from '../support/report.ts';
import { markdown, post, secret } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

test('literal plain text and server-rendered Markdown with two copyable code blocks', async ({ browser, context }) => {
  expectation(
    'Allowlisted markup in initial HTML, no external images, exact source and code copies, usable at 375 and 1366.',
  );
  const { page } = await signIn(context, 'markdown');
  const blocks = [secret('  ' + randomUUID() + '  '), secret(randomUUID().repeat(5) + '\n\tend')];
  const source = secret(
    [
      '# Heading',
      '> **bold** and *emphasis*',
      '- one\n- two',
      '<small>literal</small>',
      '[approved](https://example.test) [mail](mailto:name@example.test) ![alt](https://example.test/image.png)',
      ...blocks.map((code) => '~~~text\n' + code + '\n~~~'),
    ].join('\n\n'),
  );
  const reader = await browser.newPage({ javaScriptEnabled: false });
  let images = 0;
  await reader.route('https://example.test/**', (r) => {
    images++;
    return r.abort();
  });
  for (const format of ['plain', 'markdown']) {
    const { url } = await post(page, {
      kind: 'create',
      source,
      visibility: 'public',
      slug: '',
      requestId: randomUUID(),
      format,
    });
    await reader.goto(url);
    const note = reader.locator('#reader-note');
    if (format === 'plain') {
      expect((await note.textContent()) === source).toBe(true);
      await expect(note.locator('h1')).toHaveCount(0);
      continue;
    }
    await expect(note.locator('h1')).toHaveText('Heading');
    await expect(note.locator('blockquote strong')).toHaveText('bold');
    await expect(note.locator('li')).toHaveCount(2);
    await expect(note.locator('a')).toHaveCount(1);
    await expect(note.locator('a')).toHaveText('approved');
    await expect(note.locator('img,small')).toHaveCount(0);
    await expect(note).toContainText('<small>literal</small>');
    await expect(note).toContainText('mail alt');
    expect(images).toBe(0);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    for (const width of [375, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      await openComposer(page);
      await noteBox(page).focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(publishButton(page)).toBeFocused();
      await openLinkSettings(page);
      await markdown(page).check();
      await noteBox(page).fill('   ');
      await publishButton(page).click();
      await expect(noteBox(page)).toBeFocused();
      await page.goto(url + '?read');
      await page.locator('#theme-toggle').click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const buttons = page.getByRole('button', { name: 'Copy', exact: true });
      await expect(buttons).toHaveCount(2);
      for (const [i, value] of [...blocks, source].entries()) {
        const button = i === 2 ? page.locator('#copy-note') : buttons.nth(i);
        await button.focus();
        await button.press('Enter');
        await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())) === value).toBe(true);
      }
      await page.evaluate(() => {
        navigator.clipboard.writeText = async () => {
          throw Error('clipboard denied');
        };
      });
      await buttons.first().click();
      await expect(page.locator('#announce')).toContainText('Couldn’t copy');
      expect((await page.evaluate(() => getSelection()?.toString())) === blocks[0]).toBe(true);
      observe(width + ' px keyboard, copy, selection fallback, theme and overflow checks passed');
    }
  }
  await reader.close();
});
