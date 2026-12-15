import type { APIRoute } from 'astro';
import { issueGuest } from '../../lib/server/guest.ts';
import { json, refuseJsonRequest } from '../../lib/server/http.ts';

export const POST: APIRoute = async ({ request, cookies, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  if (locals.viewer) return json({ code: 'account_changed' }, 409);
  return json({ id: locals.guest ?? issueGuest(cookies) });
};
