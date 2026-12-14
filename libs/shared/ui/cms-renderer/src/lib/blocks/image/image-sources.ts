import type { Size } from '@codeware/shared/ui/image';
import type { Media, StockMedia } from '@codeware/shared/util/payload-types';
import { siteUploadUrl } from '@codeware/shared/util/payload-utils';

/**
 * Turns a media document into what the shared `Image` takes: a `src` and the
 * responsive sizes, each with its own url.
 *
 * Each url goes through `siteUploadUrl`: on the cms site a Payload file url
 * loads from the visitor's own origin, while a remote url, such as the
 * gallery's examples on remote storage, keeps its own.
 */
export function resolveImageSources(
  media: Media | StockMedia,
  payloadUrl: string
): { src: string; sizes: Array<Size> } {
  const { sizes = {}, url = '' } = media;

  const src = siteUploadUrl(url ?? '', payloadUrl);
  const mediaSizes = Object.values(sizes ?? {});

  // Convert media sizes to responsive image sizes
  let sizeCount = 0;
  const responsiveSizes = mediaSizes.reduce((acc, mediaSize) => {
    sizeCount++;
    if (!mediaSize.url) {
      return acc;
    }
    const size = {
      src: siteUploadUrl(mediaSize.url, payloadUrl),
      width: mediaSize.width ?? undefined,
      mimeType: mediaSize.mimeType ?? undefined,
      ignoreMedia: false
    };
    acc.push(size);
    // Append a copy of the last size with ignored media query
    // to ensure a modern image format is used as fallback
    // before the component fallback image
    if (sizeCount === mediaSizes.length) {
      acc.push({ ...size, ignoreMedia: true });
    }
    return acc;
  }, [] as Array<Size>);

  return { src, sizes: responsiveSizes };
}

/** Tailwind `sm` breakpoint, where a listing slot changes layout */
export const SM_BREAKPOINT = 640;

/**
 * Narrows responsive sizes to what a fixed slot needs, in two layouts: the
 * `sm` slot from the `sm` breakpoint up, and the `narrow` slot below it.
 * Each gets the smallest size covering its width at 2x, or the largest when
 * none does. The `sm` source comes first with a media query, the narrow one is
 * the fallback; one source when both pick the same size.
 */
export function pickSizesForSlots(
  sizes: Array<Size>,
  slots: { narrow: number; sm: number }
): Array<Size> {
  const candidates = sizes
    .filter((size) => !size.ignoreMedia && Number(size.width ?? 0) > 0)
    .sort((a, b) => Number(a.width) - Number(b.width));
  if (!candidates.length) {
    return sizes;
  }
  const pick = (displayWidth: number) =>
    candidates.find((size) => Number(size.width) >= displayWidth * 2) ??
    candidates[candidates.length - 1];
  const narrow = pick(slots.narrow);
  const sm = pick(slots.sm);
  const fallback = { ...narrow, ignoreMedia: true };
  if (sm === narrow) {
    return [fallback];
  }
  return [
    { ...sm, media: `(min-width: ${SM_BREAKPOINT}px)`, ignoreMedia: true },
    fallback
  ];
}
