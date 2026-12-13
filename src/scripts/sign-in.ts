export type SignInRequest = { ok: true } | { ok: false; message: string };

// Asks the server to email a sign-in link that brings the browser back to `next`.
export async function sendSignInLink(email: string, next: string): Promise<SignInRequest> {
  let response: Response;
  try {
    response = await fetch('/auth/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, next }),
    });
  } catch {
    return { ok: false, message: 'Couldn’t reach Slip. Check your connection and try again.' };
  }
  if (response.ok) return { ok: true };
  if (response.status === 422) return { ok: false, message: 'Enter the email address to send the link to.' };
  if (response.status === 429) return { ok: false, message: 'Too many sign-in emails. Wait a minute, then try again.' };
  return { ok: false, message: 'Couldn’t send the sign-in link. Try again.' };
}

export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+$/.test(value) && value.length <= 254;
}
