import { createServerClient, parseCookieHeader } from '@supabase/ssr';
import type { AstroCookies } from 'astro';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from 'astro:env/server';
import { secureCookies } from './http.ts';
import { logFailure } from './log.ts';

export type Viewer = { id: string; email: string };

type RequestScope = { request: Request; cookies: AstroCookies };

// The session cookie, or its chunks: sb-<project>-auth-token, sb-<project>-auth-token.0, ...
const sessionCookie = /^sb-.+-auth-token(?:\.\d+)?$/;

function requestCookies(request: Request): { name: string; value: string }[] {
  return parseCookieHeader(request.headers.get('cookie') ?? '');
}

// A Supabase client for one request. It keeps the session in HTTP-only cookies that only
// this server reads, and uses PKCE for email sign-in.
export function supabaseFor({ request, cookies }: RequestScope) {
  return createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { path: '/', httpOnly: true, sameSite: 'lax', secure: secureCookies },
    cookies: {
      getAll: () => requestCookies(request),
      setAll(list) {
        for (const { name, value, options } of list) {
          const { domain, path, expires, maxAge, httpOnly, sameSite, secure } = options;
          cookies.set(name, value, { domain, path, expires, maxAge, httpOnly, sameSite, secure });
        }
      },
    },
  });
}

// Asks the auth server who the session belongs to. Only called when a session cookie is present.
export async function resolveViewer(scope: RequestScope): Promise<Viewer | null> {
  if (!requestCookies(scope.request).some(({ name }) => sessionCookie.test(name))) return null;
  try {
    const { data, error } = await supabaseFor(scope).auth.getUser();
    if (error || !data.user?.email_confirmed_at || !data.user.email) return null;
    return { id: data.user.id, email: data.user.email.trim().toLowerCase() };
  } catch (error) {
    logFailure('viewer', error);
    return null;
  }
}
