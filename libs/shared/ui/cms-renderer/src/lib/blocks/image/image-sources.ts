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

/**
 * Narrows responsive sizes to the one a small, fixed-width slot needs: the
 * smallest that covers `displayWidth` at 2x, or the largest when none does.
 * Without a media query, so the viewport width does not pick a larger file.
 */
export function pickSizeForWidth(
  sizes: Array<Size>,
  displayWidth: number
): Array<Size> {
  const candidates = sizes
    .filter((size) => !size.ignoreMedia && Number(size.width ?? 0) > 0)
    .sort((a, b) => Number(a.width) - Number(b.width));
  if (!candidates.length) {
    return sizes;
  }
  const chosen =
    candidates.find((size) => Number(size.width) >= displayWidth * 2) ??
    candidates[candidates.length - 1];
  return [{ ...chosen, ignoreMedia: true }];
}
