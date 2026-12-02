import { getPreference, mapToRuntime } from '@codeware/app-cms/data-access';
import type { CollectionSlug, ServerProps } from 'payload';
import { cache } from 'react';

import {
  NAV_PREFERENCES_KEY,
  type NavPreferences,
  readStarred
} from './nav-preferences';

/**
 * Starred collections stored for the user, `undefined` if never chosen.
 *
 * Cached per request on the `payload` and `user` objects the server
 * components receive, so the sidebar and the dashboard share one query. Server
 * only: client code reads `nav-preferences`.
 */
export const getStarred: (
  payload: ServerProps['payload'],
  user: ServerProps['user']
) => Promise<CollectionSlug[] | undefined> = cache(async (payload, user) =>
  getPreference<NavPreferences>(
    mapToRuntime(payload, user),
    NAV_PREFERENCES_KEY
  ).then(readStarred)
);
