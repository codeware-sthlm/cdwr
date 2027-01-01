import type { CollectionSlug } from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

/**
 * A collection is tenant-scoped iff its config declares a top-level `tenant`
 * field (added by the multi-tenant plugin). Detected from config rather than a
 * hardcoded list so it stays in sync with the plugin's `collections` map.
 */
export function isTenantScoped(
  runtime: PayloadRuntime,
  slug: CollectionSlug
): boolean {
  const collection = runtime.payload.config.collections.find(
    (c) => c.slug === slug
  );
  return Boolean(
    collection?.fields.some(
      (field) => 'name' in field && field.name === 'tenant'
    )
  );
}
