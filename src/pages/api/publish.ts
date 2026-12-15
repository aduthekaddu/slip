import type { APIRoute } from 'astro';
import { requestWriter } from '../../lib/server/guest.ts';
import { json, readJson, refuseJsonRequest } from '../../lib/server/http.ts';
import { logFailure } from '../../lib/server/log.ts';
import { parsePublishRequest, publish } from '../../lib/server/publish.ts';

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  const writer = await requestWriter(locals, request, 'publish');
  if (writer instanceof Response) return writer;
  const owner = writer.id;

  const body = await readJson(request);
  const expected = body && typeof body === 'object' && 'expectedAccount' in body ? body.expectedAccount : undefined;
  if ((writer.kind === 'guest' || expected !== undefined) && expected !== owner) return json({ code: 'account_changed' }, 409);
  const parsed = parsePublishRequest(body);
  if (!parsed.ok) return parsed.status === 422 ? json(parsed.failure, 422) : json({ code: 'bad_request' }, 400);

  if (writer.kind === 'guest' && parsed.command.kind === 'create' && parsed.command.visibility === 'private')
    return json({ code: 'unauthenticated' }, 401);
  try {
    const result = await publish(writer, parsed.command);
    if ('url' in result) return json(result);
    const status =
      result.code === 'invalid' ? 422 : result.code === 'not_found' ? 404 : result.code === 'rate_limited' ? 429 : 409;
    return json(result, status);
  } catch (error) {
    logFailure('publish', error);
    return json({ code: 'unavailable' }, 500);
  }
};
