import type { APIRoute } from 'astro';
import { requestWriter } from '../../../lib/server/guest.ts';
import { db } from '../../../lib/server/db.ts';
import { json, readJson, refuseJsonRequest, positiveInt, uuid } from '../../../lib/server/http.ts';
import { destination } from '../../../lib/server/links.ts';

export const POST: APIRoute = async ({ request, locals }) => {
  const refused = refuseJsonRequest(request);
  if (refused) return refused;
  const writer = await requestWriter(locals, request, 'manage');
  if (writer instanceof Response) return writer;
  const owner = writer.id;
  const body = (await readJson(request)) as Record<string, unknown> | undefined;
  if (!body || Object.keys(body).some((k) => !['shareId', 'number'].includes(k)))
    return json({ code: 'bad_request' }, 400);
  const { shareId, number } = body;
  if (typeof shareId !== 'string' || !uuid.test(shareId) || (number !== undefined && !positiveInt(number))) {
    return json({ code: 'bad_request' }, 400);
  }
  const { url } = await db().begin((sql) => destination(sql, owner, shareId, number));
  return url ? json({ url: number ? url + '/v/' + number : url }) : json({ code: 'not_found' }, 404);
};
