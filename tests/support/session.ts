// Email sign-in for a browser context. The editor's sign-in panel is the only sign-in the
// app offers, so the tests use the same path a reader would.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { noteBox, openComposer, publishButton } from './composer.ts';
import { signInLink, uniqueEmail } from './inbox.ts';
import { recordSensitive } from './report.ts';

export type Account = { email: string; page: Page };

export async function signIn(context: BrowserContext, caseName: string): Promise<Account> {
  const email = uniqueEmail(caseName);
  const page = await context.newPage();
  page.on('request', (request) => {
    const code = new URL(request.url()).searchParams.get('code');
    if (code) recordSensitive('sign-in link', code);
  });
  await openComposer(page);
  await noteBox(page).fill(`Signing in for ${caseName}.`);
  await publishButton(page).click();
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send sign-in link', exact: true }).click();
  await expect(page.getByText('Check your inbox').first(), 'the editor confirms the email was sent').toBeVisible();
  await page.goto(await signInLink(email));
  for (const cookie of await context.cookies()) recordSensitive('cookie', cookie.value);
  await expect(page.locator('#ticket'), 'the editor shows the account as signed in').toHaveAttribute(
    'data-signed-in',
    'true',
  );
  return { email, page };
}

// Gives a second context the same session, so one account can hold two independent tabs.
export async function cloneSession(from: BrowserContext, to: BrowserContext): Promise<void> {
  await to.addCookies(await from.cookies());
}
