import type { Doc } from '@codeware/shared/util/payload-types';
import { SITEMAP_LIMIT } from '@codeware/shared/util/payload-utils';
import type { Where } from 'payload';

import type { PayloadRuntime } from '../payload-runtime.types';

import { docsReadQuery } from './docs-read-query';

/**
 * What the docs navigation reads of each doc.
 *
 * `updatedAt` is when the content last changed: the last commit of the file
 * for an imported doc, otherwise the doc's own update time.
 */
export type DocsIndexEntry = Pick<
  Doc,
  'id' | 'title' | 'path' | 'order' | 'visibility' | 'updatedAt'
> & { parent?: number | null };

/**
 * Every doc the reader may read, without content, for the tree,
 * previous/next, breadcrumbs and the sitemap.
 *
 * One read for all of them, so a doc missing here is missing everywhere. A
 * visitor who is not signed in never gets a members doc (`docsReadQuery`).
 *
 * @param runtime - Payload runtime of the site
 * @param options.draft - Read the newest versions, for a preview
 * @param options.where - Narrows further, such as the sitemap's public-only
 *   filter for a signed-in member
 */
export async function getDocsIndex(
  runtime: PayloadRuntime,
  options: { draft?: boolean; where?: Where } = {}
): Promise<Array<DocsIndexEntry>> {
  const { payload } = runtime;
  const { draft } = options;
  const query = docsReadQuery(runtime, draft, options.where);
  if (!query) {
    return [];
  }
  const { overrideAccess, where } = query;

  const result = await payload.find({
    collection: 'docs',
    where,
    depth: 0,
    draft,
    limit: SITEMAP_LIMIT,
    select: {
      title: true,
      path: true,
      parent: true,
      order: true,
      visibility: true,
      source: { committedAt: true },
      updatedAt: true
    },
    overrideAccess,
    user: payload.authenticatedUser,
    disableErrors: true
  });

  return (result?.docs ?? []).map(
    ({ id, title, path, parent, order, visibility, source, updatedAt }) => ({
      id,
      title,
      path,
      parent: typeof parent === 'object' ? (parent?.id ?? null) : parent,
      order,
      visibility,
      updatedAt: source?.committedAt ?? updatedAt
    })
  );
}
