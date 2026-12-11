import type { APIRoute } from 'astro';
import { supabaseFor } from '../../lib/server/auth.ts';
import { safeNext } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';

// The sign-in email links here through the auth server with a one-time `code`. The PKCE
// verifier cookie set by POST /auth/email must come back with it, so the exchange only
// works in the browser that asked for the link.
export const GET: APIRoute = async (context) => {
  const url = new URL(context.request.url);
  const code = url.searchParams.get('code');
  const next = safeNext(url.searchParams.get('next'));
  let signedIn = false;
  if (code) {
    try {
      const { error } = await supabaseFor(context).auth.exchangeCodeForSession(code);
      if (error) logFailure('sign-in callback', error);
      else signedIn = true;
    } catch (error) {
      logFailure('sign-in callback', error);
    }
  }
  const target = new URL(next, url);
  if (!signedIn) target.searchParams.set('signin', 'failed');
  return new Response(null, {
    status: 303,
    headers: {
      Location: `${target.pathname}${target.search}${target.hash}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
};
