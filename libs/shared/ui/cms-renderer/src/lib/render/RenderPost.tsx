'use client';

import { t } from '@codeware/shared/util/i18n';
import type { Post } from '@codeware/shared/util/payload-types';
import { readingMinutes } from '@codeware/shared/util/payload-utils';

import { ImageBlock } from '../blocks/image/ImageBlock';
import { RichText } from '../blocks/RichText';
import { Container } from '../layout/Container';
import { usePayload } from '../providers/PayloadProvider';
import { handleAsRoute } from '../utils/internal-link';
import { formatPostDate } from '../utils/post-date';

type RenderPostProps = {
  /**
   * Post data to render.
   * The app is responsible for fetching this data and handling 404s.
   */
  post: Post;
  /**
   * Where the site lists its posts, which the back button returns to.
   * Null when the app does not know, and the button is left out rather than
   * leading nowhere.
   */
  listingPath: string | null;
};

/**
 * Framework-agnostic post renderer.
 *
 * Renders a blog post with:
 * - Back button to the page listing the posts, when there is one
 * - Post title and published date
 * - Hero image (if available)
 * - Rich text content
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching post data by slug
 * - Handling 404 cases (if post is null/undefined)
 * - Providing PayloadProvider context
 *
 * @example
 * ```tsx
 * // In Next.js app
 * const post = await getPost(payload, slug);
 * if (!post) notFound();
 * return <RenderPost post={post} listingPath={listingPath} />;
 * ```
 */
export function RenderPost({ post, listingPath }: RenderPostProps) {
  const { locale, localizePath, navigate } = usePayload();
  const listingHref = listingPath ? localizePath(listingPath) : undefined;
  const minutes = readingMinutes(post);

  const handleBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!listingHref || !handleAsRoute(e)) return;
    navigate(listingHref);
  };

  return (
    <Container className="mt-16 sm:mt-32">
      <div className="xl:relative">
        <div className="mx-auto max-w-2xl">
          {listingHref && (
            <a
              href={listingHref}
              onClick={handleBackClick}
              aria-label={t(locale, 'posts.backToPosts')}
              className="group mb-8 flex h-10 w-10 items-center justify-center rounded-full bg-core-action-btn-background shadow-md ring-1 shadow-core-action-btn-shadow ring-core-action-btn-border transition hover:ring-core-action-btn-border-hover lg:absolute lg:-left-5 lg:-mt-2 lg:mb-0 xl:-top-1.5 xl:left-0 xl:mt-0"
            >
              <svg
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                className="h-4 w-4 stroke-core-action-btn-foreground transition group-hover:stroke-core-action-btn-foreground-hover"
              >
                <path
                  d="M7.25 11.25 3.75 8m0 0 3.5-3.25M3.75 8h8.5"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </a>
          )}
          <article>
            <header className="flex flex-col">
              <h1 className="mt-6 text-4xl font-bold tracking-tight text-core-headline sm:text-5xl">
                {post.title}
              </h1>
              <div className="order-first flex flex-wrap items-center text-base text-muted-foreground">
                <span className="h-4 w-0.5 rounded-full bg-border" />
                <time dateTime={post.createdAt} className="ml-3">
                  {formatPostDate(post.createdAt, locale)}
                </time>
                {minutes !== null && (
                  // One group, so a wrap never leaves the separator alone
                  <span className="whitespace-nowrap">
                    <span aria-hidden="true" className="mx-2">
                      ·
                    </span>
                    {t(locale, 'posts.readingTime', {
                      minutes: String(minutes)
                    })}
                  </span>
                )}
              </div>
            </header>
            {post.heroImage && typeof post.heroImage === 'object' && (
              <div className="prose relative mt-8">
                <ImageBlock media={post.heroImage} hideCaption />
              </div>
            )}
            <div className="prose mt-8 dark:prose-invert">
              <RichText data={post.content} />
            </div>
          </article>
        </div>
      </div>
    </Container>
  );
}
