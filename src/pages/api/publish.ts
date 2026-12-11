import type { APIRoute } from 'astro';
import { json, readJson, refuseJsonRequest } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';
import { parsePublishRequest, publish, type OwnerId } from '../../lib/server/publish.ts';

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  if (!locals.viewer) return json({ code: 'unauthenticated' }, 401);

  const parsed = parsePublishRequest(await readJson(request));
  if (!parsed.ok) return parsed.status === 422 ? json(parsed.failure, 422) : json({ code: 'bad_request' }, 400);

  try {
    return json(await publish(locals.viewer.id as OwnerId, parsed.command));
  } catch (error) {
    logFailure('publish', error);
    return json({ code: 'unavailable' }, 500);
  }
};
