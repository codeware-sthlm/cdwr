import type { Media, StockMedia } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';

import { ImageBlock } from '../blocks/image/ImageBlock';

/**
 * A cropped, lazy-loaded hero thumbnail for a listing item.
 *
 * Decorative: the item's title already names the link, so it is hidden from
 * assistive tech and renders nothing if the file fails to load.
 * Width and layout are up to the caller through `className`; `displayWidth` is
 * the widest the slot gets in CSS pixels, so a small file is loaded for it.
 */
export const ListingThumbnail = ({
  media,
  displayWidth,
  className
}: {
  media: Media | StockMedia;
  displayWidth: number;
  className?: string;
}) => (
  <div
    aria-hidden="true"
    className={cn(
      '[&_img]:aspect-3/2 [&_img]:w-full [&_img]:object-cover',
      className
    )}
  >
    <ImageBlock
      media={media}
      hideCaption
      loading="lazy"
      hideOnError
      displayWidth={displayWidth}
    />
  </div>
);
