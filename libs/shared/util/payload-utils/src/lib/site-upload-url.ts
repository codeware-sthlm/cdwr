/** Upload collections whose files Payload serves from `/api/<slug>/file/` */
const UPLOAD_COLLECTIONS = ['media', 'stock-media'] as const;

const UPLOAD_FILE_PATH = new RegExp(
  `^/api/(?:${UPLOAD_COLLECTIONS.join('|')})/file/`
);

/**
 * Where the site loads an upload from: its url as Payload returned it, made
 * fit for the origin the visitor is on.
 *
 * Payload makes an upload's url absolute on `serverURL`, which after domain
 * adoption is the primary domain. On the cms app's own site (`payloadUrl` is
 * `''`) the same app serves the file on every host it answers on, so the url
 * is cut to its path and the file loads from the visitor's own origin: the
 * primary domain, a secondary one or the Fly address. That keeps it inside the
 * CSP's `'self'`.
 *
 * Only Payload's file routes are cut. Any other absolute url, such as remote
 * storage or a third party, keeps its origin, and so does every url on an
 * external client, where `payloadUrl` is the cms host. A path is joined to
 * `payloadUrl`; a protocol-relative url (`//host/…`) counts as absolute.
 *
 * @param url - The upload's url, absolute or relative
 * @param payloadUrl - The renderer's Payload base url, `''` on the cms site
 */
export const siteUploadUrl = (url: string, payloadUrl: string): string => {
  if (!/^(?:https?:)?\/\//i.test(url)) {
    return `${payloadUrl}${url}`;
  }
  if (payloadUrl !== '') {
    return url;
  }

  let parsed: URL;
  try {
    // The base only gives a protocol-relative url its scheme
    parsed = new URL(url, 'https://base.invalid');
  } catch {
    return url;
  }

  return UPLOAD_FILE_PATH.test(parsed.pathname)
    ? `${parsed.pathname}${parsed.search}${parsed.hash}`
    : url;
};
