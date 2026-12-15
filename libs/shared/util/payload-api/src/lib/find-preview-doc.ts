import type { DocData } from '@codeware/shared/util/payload-utils';

import { createRequestInit } from './utils/create-request-init';
import type { RequestBaseOptions } from './utils/types';

/** The header the preview token travels in, as the cms endpoint reads it */
const previewTokenHeader = 'x-preview-token';

/** What the cms needs to hand out the draft of one document */
export type PreviewDocGrant = {
  /** The preview token the host admin minted for this document */
  token: string;
  collection: string;
  id: string;
  locale: string;
};

/**
 * Find the draft of one document through the cms `preview-doc` endpoint.
 *
 * The token must have been minted for exactly this collection, id and locale.
 * Built on `fetch` rather than `invokeRequest`: the answer is a `DocData`, and
 * `payload-types` cannot name it without a dependency cycle.
 *
 * @param grant - The document to read and the token that allows it.
 * @param options - The options to find the document with.
 * @returns The draft, or `null` when the document is gone.
 * @throws A formatted error message when the request fails.
 */
export const findPreviewDoc = async (
  grant: PreviewDocGrant,
  options: RequestBaseOptions
): Promise<DocData | null> => {
  const { apiUrl, debug, headers, ...init } = options;
  const { collection, id, locale, token } = grant;

  const params = new URLSearchParams({ collection, id, locale });
  const url = `${apiUrl}/api/preview-doc?${params}`;

  const requestInit = createRequestInit('GET', {
    headers: { ...headers, [previewTokenHeader]: token },
    requestCredentials: init.requestCredentials,
    signatureVertification: init.signatureVertification,
    tenantApiKey: init.tenantApiKey
  });

  if (debug) {
    // Named, not printed: the headers carry the credentials and the token
    console.log(`[PAYLOAD REQUEST] GET ${apiUrl}/api/preview-doc`, {
      headers: Object.keys(requestInit.headers ?? {})
    });
  }

  const response = await fetch(url, requestInit);

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `Error fetching preview of '${collection}/${id}': ${response.statusText || response.status}`
    );
  }

  return (await response.json()) as DocData;
};
