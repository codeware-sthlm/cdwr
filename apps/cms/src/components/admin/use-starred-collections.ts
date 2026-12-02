'use client';

import type { User } from '@codeware/shared/util/payload-types';
import { useAuth, usePreferences } from '@payloadcms/ui';
import type { CollectionSlug } from 'payload';
import { useCallback, useSyncExternalStore } from 'react';

import { NAV_PREFERENCES_KEY, type NavPreferences } from './nav-preferences';

/** Value of the store: `undefined` means the user has never chosen. */
type Starred = CollectionSlug[] | undefined;

/** Who a value belongs to, so it is never shown to the next user. */
type StarredEntry = {
  userId: User['id'] | undefined;
  value: Starred;
};

export type StarredStore = {
  /** The last entry set, `undefined` if none (or it was cleared). */
  get: () => StarredEntry | undefined;
  set: (next: StarredEntry | undefined) => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Small external store, so every component showing the starred collections
 * updates together. Separate from React to stay testable.
 */
export function createStarredStore(): StarredStore {
  let entry: StarredEntry | undefined;
  const listeners = new Set<() => void>();

  return {
    get: () => entry,
    set: (next) => {
      entry = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

/**
 * The value the store holds for a user, `fallback` when it holds none or
 * another user's.
 */
export function readStarredFor(
  entry: StarredEntry | undefined,
  userId: User['id'] | undefined,
  fallback: Starred
): Starred {
  return entry && entry.userId === userId ? entry.value : fallback;
}

const store = createStarredStore();

/**
 * Starred collections, live across the dashboard and the sidebar and
 * persisted to the user's admin preferences.
 *
 * Until the user stars something this session, the server-resolved preference
 * is returned. A value set by another user (logout and login without a
 * reload) is ignored. The server snapshot never reads the module store, which
 * is shared between requests there.
 *
 * @param initial - Starred slugs read server-side, `undefined` if never chosen.
 * @returns The starred slugs (`undefined` for "use defaults") and a setter.
 */
export function useStarredCollections(initial: Starred): {
  starred: Starred;
  setStarred: (next: CollectionSlug[]) => void;
} {
  const { user } = useAuth<User>();
  const { setPreference } = usePreferences();
  const userId = user?.id;

  const starred = useSyncExternalStore(
    store.subscribe,
    () => readStarredFor(store.get(), userId, initial),
    () => initial
  );

  const setStarred = useCallback(
    (next: CollectionSlug[]) => {
      const previous = store.get();
      const entry: StarredEntry = { userId, value: next };
      store.set(entry);
      // Merge flag keeps any other nav preferences
      setPreference<NavPreferences>(
        NAV_PREFERENCES_KEY,
        { starred: next },
        true
      ).catch(() => {
        // Not stored, so do not keep showing it, unless a newer set took over
        if (store.get() === entry) {
          store.set(previous);
        }
      });
    },
    [setPreference, userId]
  );

  return { starred, setStarred };
}
