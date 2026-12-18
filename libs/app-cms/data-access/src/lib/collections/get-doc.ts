import type { Doc } from '@codeware/shared/util/payload-types';

import type { PayloadRuntime } from '../payload-runtime.types';

import { docsReadQuery } from './docs-read-query';
import type { QuerySingleOptions } from './types';

/**
 * Fetch a single doc by its path under `/docs`.
 *
 * Returns null when the doc is not found or the reader may not read it: a
 * visitor who is not signed in never gets a members doc (`docsReadQuery`).
 *
 * Default options:
 * - depth: 2
 *
 * @param runtime - Payload runtime of the site
 * @param path - The doc's path, such as `agent-queue/map`
 * @param options - Optional query options
 * @returns Doc or null
 */
export async function getDoc(
  runtime: PayloadRuntime,
  path: string,
  options: QuerySingleOptions = {}
): Promise<Doc | null> {
  const { payload } = runtime;
  const { depth = 2, draft } = options;
  const query = docsReadQuery(runtime, draft, { path: { equals: path } });
  if (!query) {
    return null;
  }
  const { overrideAccess, where } = query;

  // Docs are not localized, so no locale is passed
  const result = await payload.find({
    collection: 'docs',
    where,
    depth,
    draft,
    limit: 1,
    overrideAccess,
    // The search text is for the search's SQL; a visitor's read overrides the
    // field's access, so it is left out here
    select: { searchText: false },
    user: payload.authenticatedUser,
    disableErrors: true
  });

  return result.totalDocs ? result.docs[0] : null;
}
