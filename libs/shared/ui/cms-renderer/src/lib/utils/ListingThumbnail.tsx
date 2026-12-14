'use client';
import type { Media, StockMedia } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import { useState } from 'react';

import { ImageBlock } from '../blocks/image/ImageBlock';

/**
 * A cropped, lazy-loaded hero thumbnail for a listing item.
 *
 * Decorative: the item's title already names the link, so it is hidden from
 * assistive tech and renders nothing, wrapper included, if the file fails to load.
 * Width and layout are up to the caller through `className`; `displayWidths`
 * are the widest the slot gets in CSS pixels below the `sm` breakpoint and from
 * it up, so a small file is loaded for each.
 */
export const ListingThumbnail = ({
  media,
  displayWidths,
  className
}: {
  media: Media | StockMedia;
  displayWidths: { narrow: number; sm: number };
  className?: string;
}) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return null;
  }

  return (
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
        displayWidths={displayWidths}
        onError={() => setFailed(true)}
      />
    </div>
  );
};
