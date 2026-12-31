/** What the submissions list shows; `all` is the default and has no param */
export const SHOW_FILTERS = ['all', 'unread', 'failed'] as const;

export type ShowFilter = (typeof SHOW_FILTERS)[number];

/**
 * Read the show filter from the list's search params.
 *
 * `?show=` wins; the legacy `?unread=true` (old bookmarks) reads as
 * `unread`. Anything else falls back to `all`.
 */
export const toShowFilter = (
  searchParams: Record<string, string | string[] | undefined> | undefined
): ShowFilter => {
  const show = SHOW_FILTERS.find((option) => option === searchParams?.['show']);
  if (show) {
    return show;
  }
  return searchParams?.['unread'] === 'true' ? 'unread' : 'all';
};
