import { existsSync } from 'fs';
import { join } from 'path';

import { MISSING_ASSET_ROUTE, missingAssetRewrites } from './missing-asset';

describe('missing asset rewrites', () => {
  it('rewrites only after the real files are served', () => {
    expect(missingAssetRewrites.beforeFiles).toEqual([]);
    expect(missingAssetRewrites.fallback).toEqual([]);
    expect(missingAssetRewrites.afterFiles).toEqual([
      { source: '/_next/static/:path*', destination: MISSING_ASSET_ROUTE }
    ]);
  });

  it('points at a route that exists', () => {
    expect(
      existsSync(join(__dirname, '../app', MISSING_ASSET_ROUTE, 'route.ts'))
    ).toBe(true);
  });
});
