import { randomBytes } from 'node:crypto';
import { runner } from './env.ts';
import { recordSensitive } from './report.ts';

type SearchResult = { messages: { ID: string }[] };
type Message = { Text: string };

export function uniqueEmail(caseName: string): string {
  const email = `${caseName}-${randomBytes(6).toString('hex')}@example.test`;
  recordSensitive('address',email);
  return email;
}

async function mailpit<T>(path: string): Promise<T> {
  const response = await fetch(`${runner.mailpitUrl}${path}`);
  if (!response.ok) throw new Error(`Mailpit returned ${response.status} for ${path.split('?')[0]}.`);
  return (await response.json()) as T;
}

// Waits for the newest email to the address and returns its sign-in link.
export async function signInLink(email: string, previousMessages = 0): Promise<string> {
  const search = `/api/v1/search?${new URLSearchParams({ query: `to:"${email}"` })}`;
  const deadline = Date.now() + 20_000;
  for (;;) {
    const { messages } = await mailpit<SearchResult>(search);
    const latest = messages.length > previousMessages ? messages[0] : undefined;
    if (latest) {
      const message = await mailpit<Message>(`/api/v1/message/${encodeURIComponent(latest.ID)}`);
      const match = message.Text.match(/https?:\/\/[^\s"'<>()]+\/auth\/v1\/verify\?[^\s"'<>()]+/);
      if (!match) throw new Error(`The email to ${email} has no /auth/v1/verify link.`);
      const link = match[0].replaceAll('&amp;', '&');
      recordSensitive('sign-in link', link);
      const token = new URL(link).searchParams.get('token');
      if (token) recordSensitive('sign-in link', token);
      return link;
    }
    if (Date.now() > deadline) throw new Error(`No email reached ${email} within 20 s.`);
    await new Promise((done) => setTimeout(done, 250));
  }
}
