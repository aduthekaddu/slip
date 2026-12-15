import type { APIRoute } from 'astro';
import { SUPABASE_URL } from 'astro:env/server';
import { bucket } from '../../../scripts/bucket.ts';
import { db } from './db.ts';
import { uuid } from './http.ts';
import { address, readVersion } from './read.ts';
import { ownedNote } from './ownership.ts';

const missing = () => new Response(null, { status: 404 });
const unavailable = () => new Response(null, { status: 503, headers: { 'Retry-After': '5' } });
function serve(preview: boolean): APIRoute {
  return async ({ params, locals, request, cookies }) => {
    const id = params.imageId;
    if (!id || !uuid.test(id) || !params.number) return missing();
    const note = preview
      ? await ownedNote(locals.viewer?.id ?? locals.guest, params.slug ?? '', params.number)
      : await readVersion(address(params), params.number, locals.viewer, cookies);
    if (!note || note === 'locked' || !note.images.some((image) => image.imageId === id)) return missing();
    const [file] =
      await db()`select object_key,mime,bytes from slip.screenshots where share_id=${note.id} and id=${id}`;
    if (!file) return missing();
    const key = process.env.SLIP_STORAGE_KEY;
    if (!key) return unavailable();
    const headers = {
      'Content-Type': file.mime,
      'Content-Length': String(file.bytes),
      'X-Content-Type-Options': 'nosniff',
    };
    try {
      const response = await fetch(
        SUPABASE_URL + '/storage/v1/object/authenticated/' + bucket + '/' + file.object_key,
        {
          method: request.method,
          headers: { apikey: key, Authorization: 'Bearer ' + key },
          redirect: 'error',
        },
      );
      if (!response.ok || Number(response.headers.get('content-length')) !== file.bytes) {
        await response.body?.cancel();
        return unavailable();
      }
      return new Response(request.method === 'HEAD' ? null : response.body, { headers });
    } catch {
      return unavailable();
    }
  };
}
export const readerImage = serve(false);
export const ownerImage = serve(true);
