import type { APIRoute } from 'astro';
import { supabaseFor } from '../../lib/server/auth.ts';
import { appOrigin, json, readJson, refuseJsonRequest, safeNext } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';

const emailShape = /^[^\s@]+@[^\s@]+$/;

// Emails a sign-in link that returns to `next`. The PKCE verifier cookie set here must
// come back with the link, so the link only works in the browser that asked for it.
export const POST: APIRoute = async (context) => {
  const refused = refuseJsonRequest(context.request);
  if (refused) return refused;

  const body = await readJson(context.request);
  const { email, next } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const address = typeof email === 'string' ? email.trim() : '';
  if (address.length > 254 || !emailShape.test(address)) return json({ code: 'invalid_email' }, 422);

  const callback = `${appOrigin}/auth/callback?${new URLSearchParams({ next: safeNext(next) })}`;
  try {
    const { error } = await supabaseFor(context).auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: callback, shouldCreateUser: true },
    });
    if (error) {
      logFailure('sign-in email', error);
      return json({ code: 'not_sent' }, error.status === 429 ? 429 : 502);
    }
  } catch (error) {
    logFailure('sign-in email', error);
    return json({ code: 'not_sent' }, 502);
  }
  return json({ sent: true });
};
