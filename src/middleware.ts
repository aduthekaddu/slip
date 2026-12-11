import { defineMiddleware } from 'astro:middleware';
import { resolveViewer } from './lib/server/auth.ts';

// Every page and endpoint sees the server-verified account, or null when signed out.
export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.viewer = await resolveViewer(context);
  return next();
});
