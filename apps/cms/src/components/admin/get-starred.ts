import { getPreference, mapToRuntime } from '@codeware/app-cms/data-access';
import type { ServerProps } from 'payload';
import { cache } from 'react';

import {
  NAV_PREFERENCES_KEY,
  type NavPreferences,
  type StarredEntry,
  readStarred
} from './nav-preferences';

/**
 * Starred collections stored for the user, with the user they belong to.
 *
 * Cached per request on the `payload` and `user` objects the server
 * components receive, so the sidebar and the dashboard share one query. Server
 * only: client code reads `nav-preferences`.
 */
export const getStarred: (
  payload: ServerProps['payload'],
  user: ServerProps['user']
) => Promise<StarredEntry> = cache(async (payload, user) => ({
  userId: user?.id,
  value: await getPreference<NavPreferences>(
    mapToRuntime(payload, user),
    NAV_PREFERENCES_KEY
  ).then(readStarred)
}));
