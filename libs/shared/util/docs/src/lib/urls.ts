export const REPO_URL = 'https://github.com/codeware-sthlm/cdwr';

const withAnchor = (url: string, anchor?: string): string =>
  anchor ? `${url}#${anchor}` : url;

/** Site-relative url of a docs page; the anchor is given without `#`. */
export const docsUrl = (path: string, anchor?: string): string =>
  withAnchor(`/docs/${path}`, anchor);

export const repoFileUrl = (repoPath: string, anchor?: string): string =>
  withAnchor(`${REPO_URL}/blob/main/${repoPath}`, anchor);

/** A file at a given ref, such as the commit a doc was imported from. */
export const repoBlobUrl = (repoPath: string, ref: string): string =>
  `${REPO_URL}/blob/${ref}/${repoPath}`;
