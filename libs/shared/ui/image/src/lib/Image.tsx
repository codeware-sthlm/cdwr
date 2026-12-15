'use client';
import { t } from '@codeware/shared/util/i18n';
import { ImageOffIcon } from 'lucide-react';
import { ComponentPropsWithoutRef, JSX, useState } from 'react';

export type Size = {
  /** Image source */
  src: string;

  /** Media query for this source, instead of the default `(max-width: <width>px)` */
  media?: string;

  /** Whether to ignore media queries for this image */
  ignoreMedia?: boolean;

  /** Image MIME type */
  mimeType?: string;

  /** Image width */
  width?: string | number;
};

/**
 * Responsive image component that uses the `<picture>` element
 * to serve different images for different screen sizes.
 *
 * This is a good way to improve performance by serving smaller images
 * to smaller screens. The browser will automatically select the best image
 * based on the screen size and resolution.
 *
 * When the image fails to load, a broken image icon with an error message will be displayed.
 * This can be customized by passing a component to `errorComponent` property,
 * or suppressed with `hideOnError` for a decorative image.
 */
export const Image = ({
  src: fallbackSrc,
  alt,
  height,
  width: fallbackWidth,
  sizes,
  locale = 'en',
  errorComponent,
  loading,
  hideOnError,
  onError
}: {
  /** Fallback image source to use when an image can not be loaded from `sizes` */
  src: string;
  /** Image alternative text for improved SEO and accessibility */
  alt: string;
  /** Fallback image height information */
  height?: string | number;
  /** Fallback image width information */
  width?: string | number;

  /** Responsive image sizes */
  sizes?: Array<Size>;

  /** Error component to display when image fails to load */
  errorComponent?: JSX.Element;

  /** Native loading hint for the image. Defaults to the browser's own (eager). */
  loading?: 'lazy' | 'eager';

  /** Render nothing when the image fails to load, for a decorative image */
  hideOnError?: boolean;

  /** Called when the image fails to load */
  onError?: () => void;

  /** Locale for UI strings. Defaults to 'en'. */
  locale?: string;
} & ComponentPropsWithoutRef<'picture'>) => {
  const [error, setError] = useState(false);

  const fallbackError = (
    <div className="flex flex-col items-center text-destructive opacity-70">
      <ImageOffIcon className="" />
      <span className="mt-2 text-sm">{t(locale, 'image.loadFailed')}</span>
    </div>
  );

  if (error && hideOnError) {
    return null;
  }

  return (
    (error && (errorComponent ?? fallbackError)) || (
      <picture>
        {(sizes ?? [])
          .sort((a, b) => Number(a.width ?? 0) - Number(b.width ?? 0))
          .map(({ ignoreMedia, media, mimeType, src, width }, index) => (
            <source
              key={index}
              srcSet={`${src}${width ? ` ${width}w` : ''}`}
              media={
                media ??
                (width && !ignoreMedia ? `(max-width: ${width}px)` : undefined)
              }
              type={mimeType}
            />
          ))}
        <img
          src={fallbackSrc}
          alt={alt}
          width={fallbackWidth}
          height={height}
          loading={loading}
          onError={() => {
            setError(true);
            onError?.();
          }}
        />
      </picture>
    )
  );
};
