import { defineMiddleware } from 'astro:middleware';
import { guestId } from './lib/server/guest.ts';
import { resolveViewer } from './lib/server/auth.ts';
import { markShareResponse } from './lib/server/share-response.ts';
import { logFailure } from './lib/server/log.ts';

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.viewer = await resolveViewer(context);
  if (!context.locals.viewer) context.locals.guest = guestId(context.cookies);
  if (!/^\/(?:share|l|my-shares|api\/(?:shares|publish|guest))(?:\/|$)/.test(context.url.pathname)) return next();
  let response;
  try {
    response = await next();
  } catch (error) {
    logFailure('share', error);
    response = new Response(null, { status: 500 });
  }
  markShareResponse(response.headers);
  return response;
});
