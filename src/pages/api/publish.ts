import type { APIRoute } from 'astro';
import { json, readJson, refuseJsonRequest } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';
import { parsePublishRequest, publish } from '../../lib/server/publish.ts';

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  if (!locals.viewer) return json({ code: 'unauthenticated' }, 401);

  const body = await readJson(request);
  if (body && typeof body === 'object' && 'expectedAccount' in body && body.expectedAccount !== locals.viewer.id) {
    return json({ code: 'account_changed' }, 409);
  }
  const parsed = parsePublishRequest(body);
  if (!parsed.ok) return parsed.status === 422 ? json(parsed.failure, 422) : json({ code: 'bad_request' }, 400);

  try {
    const result = await publish(locals.viewer.id, parsed.command);
    if ('url' in result) return json(result);
    const status =
      result.code === 'invalid' ? 422 : result.code === 'not_found' ? 404 : result.code === 'rate_limited' ? 429 : 409;
    return json(result, status);
  } catch (error) {
    logFailure('publish', error);
    return json({ code: 'unavailable' }, 500);
  }
};
