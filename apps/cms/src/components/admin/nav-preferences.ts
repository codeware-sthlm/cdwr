import type { User } from '@codeware/shared/util/payload-types';
import type { CollectionSlug } from 'payload';

/** Key of the admin preference holding the user's sidebar choices. */
export const NAV_PREFERENCES_KEY = 'admin-nav';

/** Shape of the stored `admin-nav` preference. */
export type NavPreferences = {
  /** Collections starred for the sidebar, in the user's order. */
  starred?: CollectionSlug[];
};

/**
 * Starred slugs and the user they belong to, so one user's list is never shown
 * to the next. `value` is `undefined` when the user has never chosen.
 */
export type StarredEntry = {
  userId: User['id'] | undefined;
  value: CollectionSlug[] | undefined;
};

/** Starred until the user chooses otherwise. */
const DEFAULT_STARRED = [
  'pages',
  'posts',
  'media',
  'navigation',
  'site-settings',
  'form-submissions'
] satisfies CollectionSlug[];

/** System users also get Workspaces by default. */
const DEFAULT_STARRED_SYSTEM = [
  ...DEFAULT_STARRED,
  'tenants'
] satisfies CollectionSlug[];

/**
 * Narrow a stored preference value to the starred slugs.
 *
 * @returns The string entries of `starred`, deduplicated and in order, or
 * `undefined` when the user has never chosen (an empty array is a choice).
 */
export function readStarred(value: unknown): CollectionSlug[] | undefined {
  if (typeof value !== 'object' || value === null || !('starred' in value)) {
    return undefined;
  }
  const { starred } = value;
  if (!Array.isArray(starred)) {
    return undefined;
  }
  // Stored data is untrusted: slugs that no longer exist are dropped later
  // against the visible collections
  const slugs = starred.filter(
    (entry): entry is CollectionSlug => typeof entry === 'string'
  );
  return [...new Set(slugs)];
}

/**
 * The starred collections to show: the stored choice, or the role's defaults
 * when there is none, limited to what the user can see.
 */
export function resolveStarred(
  stored: CollectionSlug[] | undefined,
  {
    isSystemUser,
    visible
  }: { isSystemUser: boolean; visible: readonly CollectionSlug[] }
): CollectionSlug[] {
  const chosen =
    stored ?? (isSystemUser ? DEFAULT_STARRED_SYSTEM : DEFAULT_STARRED);
  return chosen.filter((slug) => visible.includes(slug));
}

/** Unstar a starred collection, or star it at the end of the list. */
export function toggleStarred(
  current: CollectionSlug[],
  slug: CollectionSlug
): CollectionSlug[] {
  return current.includes(slug)
    ? current.filter((entry) => entry !== slug)
    : [...current, slug];
}

/** Move the entry at `from` to position `to`; out-of-range indexes change nothing. */
export function moveStarred(
  current: CollectionSlug[],
  from: number,
  to: number
): CollectionSlug[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= current.length ||
    to >= current.length
  ) {
    return current;
  }
  const next = [...current];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
