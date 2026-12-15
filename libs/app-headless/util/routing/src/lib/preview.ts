/** The search param the host admin's live preview url carries the token in */
export const PREVIEW_PARAM = 'preview';

/** The header a server function call from a preview carries the token in */
export const PREVIEW_TOKEN_HEADER = 'x-preview-token';

/**
 * A verified preview token: one document of this tenant, in one locale,
 * framed by one admin origin.
 */
export type PreviewGrant = {
  /** The token as given, passed on to the cms */
  token: string;
  collection: string;
  id: string;
  locale: string;
  /** The host admin's origin, normalised */
  origin: string;
};

const isGrant = (value: unknown): value is PreviewGrant => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const grant = value as Record<string, unknown>;
  return (['token', 'collection', 'id', 'locale', 'origin'] as const).every(
    (key) => typeof grant[key] === 'string'
  );
};

/** The preview grant the security middleware put on the request context, if any */
export function previewFrom(context: unknown): PreviewGrant | null {
  if (typeof context !== 'object' || context === null) {
    return null;
  }

  return 'preview' in context && isGrant(context.preview)
    ? context.preview
    : null;
}

/** The preview token in a search string, as the browser holds it */
export function previewTokenIn(search: string): string | null {
  return new URLSearchParams(search).get(PREVIEW_PARAM) || null;
}
