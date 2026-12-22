// Plain TypeScript with no imports: `next.config.mjs` loads it with its types
// stripped

/** The route that answers a missing `_next/static` file */
export const MISSING_ASSET_ROUTE = '/api/missing-asset';

/**
 * A `_next/static` file that doesn't exist: a stale chunk after a deploy, or a
 * crawler's doubled `/_next/static/chunks/static/chunks/…` path.
 *
 * Next serves the real files before `afterFiles` rewrites, so only a miss gets
 * here. In `beforeFiles` it would answer every chunk with a 404. Without it the
 * miss falls through to the site's catch-all and queries Postgres for nothing
 */
export const missingAssetRewrites = {
  beforeFiles: [],
  afterFiles: [
    { source: '/_next/static/:path*', destination: MISSING_ASSET_ROUTE }
  ],
  fallback: []
};
