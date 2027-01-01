'use client';

import { t } from '@codeware/shared/util/i18n';
import type {
  Post,
  PostsBlock as PostsBlockProps
} from '@codeware/shared/util/payload-types';
import {
  getExcerpt,
  readingMinutes
} from '@codeware/shared/util/payload-utils';
import { ChevronRightIcon } from 'lucide-react';

import { usePayload } from '../../providers/PayloadProvider';
import { handleAsRoute } from '../../utils/internal-link';
import { ListingThumbnail } from '../../utils/ListingThumbnail';
import { formatPostDate } from '../../utils/post-date';

type Props = PostsBlockProps & {
  /**
   * Pre-fetched posts to render.
   * The app is responsible for fetching these server-side.
   */
  posts: Array<Post>;
};

/**
 * Renders a listing of posts in Spotlight-style layout.
 *
 * Posts are pre-fetched server-side and passed in via the `posts` prop.
 * The block is configured via the Payload `posts` block fields (title, description, limit).
 */
export function PostsBlock({ title, description, posts }: Props) {
  const { locale, localizePath, navigate } = usePayload();

  if (!posts.length) {
    return null;
  }

  const hasImages = posts.some(
    ({ heroImage }) => typeof heroImage === 'object' && heroImage
  );

  return (
    <div>
      {/* A section under the page's hero, which holds its one h1 */}
      {(title || description) && (
        <header className="mb-9 max-w-xl">
          {title && (
            <h2 className="text-3xl font-semibold tracking-tight text-core-headline">
              {title}
            </h2>
          )}
          {description && (
            <p className="mt-3.5 text-base leading-relaxed text-muted-foreground first:mt-0">
              {description}
            </p>
          )}
        </header>
      )}
      <div>
        <div className="space-y-16 md:border-l md:border-border/40 md:pl-6">
          {posts.map((post) => {
            const minutes = readingMinutes(post);
            return (
              <article
                key={post.id}
                className="md:grid md:grid-cols-4 md:gap-8"
              >
                {/* The narrow md rail stacks the reading time under the date
                    rather than leaving the separator at a line break */}
                <div className="relative z-10 mb-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground md:col-span-1 md:flex-col md:items-start">
                  <time dateTime={post.createdAt}>
                    {formatPostDate(post.createdAt, locale)}
                  </time>
                  {minutes !== null && (
                    <>
                      <span aria-hidden="true" className="md:hidden">
                        ·
                      </span>
                      <span>
                        {t(locale, 'posts.readingTime', {
                          minutes: String(minutes)
                        })}
                      </span>
                    </>
                  )}
                </div>
                <a
                  href={localizePath(`/posts/${post.slug}`)}
                  onClick={(e) => {
                    if (!handleAsRoute(e)) return;
                    navigate(localizePath(`/posts/${post.slug}`));
                  }}
                  className="group relative outline-none md:col-span-3"
                >
                  {/* The surface grows in only for a visitor who allows motion,
                    and shows where the keyboard is as well as the pointer */}
                  <span className="absolute -inset-x-4 -inset-y-6 z-0 bg-accent opacity-0 transition duration-200 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 group-focus-visible:ring-2 group-focus-visible:ring-core-link/40 motion-safe:scale-95 motion-safe:group-hover:scale-100 motion-safe:group-focus-visible:scale-100 sm:-inset-x-6 sm:rounded-2xl" />
                  <div className="relative z-10 sm:flex sm:items-start sm:gap-6">
                    {typeof post.heroImage === 'object' && post.heroImage ? (
                      <ListingThumbnail
                        media={post.heroImage}
                        displayWidths={{ narrow: 640, sm: 192 }}
                        className="mb-4 sm:mb-0 sm:w-48 sm:shrink-0"
                      />
                    ) : (
                      hasImages && (
                        // Keeps titles aligned with the posts that have an image
                        <div
                          aria-hidden="true"
                          className="hidden sm:block sm:w-48 sm:shrink-0"
                        />
                      )
                    )}
                    <div className="min-w-0 flex-1">
                      <h2 className="text-base font-semibold tracking-tight text-core-headline group-hover:text-core-link">
                        {post.title}
                      </h2>
                      <p className="mt-2 text-sm text-core-text">
                        {getExcerpt(post)}
                      </p>
                      <div
                        aria-hidden="true"
                        className="mt-4 flex items-center gap-2 text-sm font-medium text-core-link"
                      >
                        {t(locale, 'posts.readMore')}
                        <ChevronRightIcon className="size-3" />
                      </div>
                    </div>
                  </div>
                </a>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
