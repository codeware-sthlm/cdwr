import type { UploadConfig } from 'payload';

type ExternalFileHeaderFilter = NonNullable<
  UploadConfig['externalFileHeaderFilter']
>;

const originOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/**
 * The headers Payload sends when it fetches an upload's file by url.
 *
 * A crop or focal-point edit of a stored image, with no new file, makes Payload
 * fetch the file back from its own `/api/media/file/…` url with the editor's
 * cookie. Payload's default sends that cookie with no `Origin` and no
 * `Sec-Fetch-Site`, so the CSRF check in `extractJWT` drops it, the request runs
 * anonymous and a private file answers 403.
 *
 * When the destination is the cms itself, the fetch is the server reading from
 * itself on the editor's behalf: it sends the cookie with
 * `Sec-Fetch-Site: same-origin`, which `extractJWT` accepts, and the file's own
 * access control still decides. Payload's `isSameOrigin` covers only a relative
 * url, while an update reads the stored url absolute (`serverURL` + path), so
 * each hop's origin is also compared with the cms's own urls, read per call
 * since domain adoption can change `serverURL` after boot. Any other
 * destination gets no headers at all. Nothing else of the incoming request
 * (`Authorization`, `host`, …) is ever forwarded: with a filter set, Payload no
 * longer filters for us.
 */
export const externalFileHeaders =
  (ownURLs: () => Array<string | undefined>): ExternalFileHeaderFilter =>
  (headers, context): Record<string, string> => {
    const origin = originOf(context?.url);
    const isOwnOrigin =
      context?.isSameOrigin ||
      (!!origin && ownURLs().some((url) => originOf(url) === origin));
    return isOwnOrigin
      ? { cookie: headers.cookie ?? '', 'sec-fetch-site': 'same-origin' }
      : {};
  };
