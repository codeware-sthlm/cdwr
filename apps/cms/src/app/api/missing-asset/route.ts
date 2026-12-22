/**
 * Where a `/_next/static` request that matched no file is rewritten
 * (`missingAssetRewrites`). Without it the miss falls through to the site's
 * catch-all, whose layouts and page query Postgres before they find nothing,
 * and a burst of them drains the pool. A bare 404 renders nothing.
 */
export function GET() {
  return new Response(null, {
    status: 404,
    headers: {
      'Cache-Control': 'no-store',
      'x-robots-tag': 'noindex'
    }
  });
}
