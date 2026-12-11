// Headers for every response that can carry share content or reveal whether a share exists.
// Shared caches must not keep it, the URL must not leak through Referer, and search engines
// must not index it.
export function markShareResponse(headers: Headers): void {
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
}
