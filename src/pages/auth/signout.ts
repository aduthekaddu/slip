import type { APIRoute } from 'astro';
import { supabaseFor } from '../../lib/server/auth.ts';
import { isSameOrigin } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';

export const POST: APIRoute = async (context) => {
  if (!isSameOrigin(context.request)) return new Response(null, { status: 403 });
  try {
    const { error } = await supabaseFor(context).auth.signOut({ scope: 'local' });
    if (error) logFailure('sign-out', error);
  } catch (error) {
    logFailure('sign-out', error);
  }
  return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store' } });
};
