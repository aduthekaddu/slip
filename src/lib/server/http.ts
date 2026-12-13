import { SLIP_ORIGIN } from 'astro:env/server';

// The public origin, for example http://127.0.0.1:4321, without a trailing slash.
export const appOrigin = new URL(SLIP_ORIGIN).origin;
export const secureCookies = new URL(SLIP_ORIGIN).protocol === 'https:';

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function isSameOrigin(request: Request): boolean {
  return request.headers.get('sec-fetch-site') === 'same-origin' || request.headers.get('origin') === appOrigin;
}

// JSON endpoints take only same-origin JSON. Returns the response that refuses anything else.
export function refuseJsonRequest(request: Request): Response | null {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return json({ code: 'unsupported_media_type' }, 415);
  }
  if (!isSameOrigin(request)) return json({ code: 'forbidden' }, 403);
  return null;
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

// Allow canonical short readers, editor and library paths. Keep reader tokens and query
// strings out of the email and callback, even when the browser has a stale URL.
export function safeNext(value: unknown): string {
  if (
    typeof value === 'string' &&
    /^\/(?:my-shares(?:\/[a-z0-9-]{1,64})?|share\/[a-z0-9-]{1,64}\/edit)\/?$/.test(value)
  ) {
    return value;
  }
  if(typeof value==='string'){
    const short=/^\/share\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/v\/([1-9][0-9]{0,9}))?$/.exec(value);
    if(short&&(!short[1]||positiveInt(Number(short[1]))))return value;
  }
  return '/';
}

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function positiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
}
