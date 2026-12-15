'use client';

import type { ThemeStudioBlock as ThemeStudioBlockProps } from '@codeware/shared/util/payload-types';
import { Suspense, lazy, useSyncExternalStore } from 'react';

import { InlineText } from '../../utils/InlineText';

/**
 * Theme studio — the real studio, in a page.
 *
 * The same component the admin's theme library opens, with the two things
 * that write anywhere switched off: no export to committed files, no save to
 * a site. Everything else is the studio itself — the derivation, the contrast
 * report, the randomiser — so what a visitor sees is exactly what an editor
 * gets. That is the point, and it is why this is not a lighter copy.
 *
 * The studio itself lives behind a lazy import. The renderer's block map is a
 * client component, so everything it names ships to every page; the studio
 * and its colour engine should reach only the page that shows them.
 */
const ThemeStudioEmbed = lazy(() => import('./ThemeStudioEmbed'));

const Loading = () => (
  <p className="px-6 py-16 text-center text-sm text-muted-foreground">
    Loading the studio…
  </p>
);

// Tailwind's `lg`, in rem as it is, so the CSS fallback and this agree at any
// browser font size
const DESKTOP = '(min-width: 64rem)';

const subscribeDesktop = (notify: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};

const isDesktop = () => window.matchMedia(DESKTOP).matches;

// The server cannot know, so it renders what suits a phone; CSS below hides
// the note and shows the loading line on desktop until the client has decided
const serverSnapshot = () => false;

export const ThemeStudioBlock: React.FC<ThemeStudioBlockProps> = ({
  eyebrow,
  heading,
  intro,
  startFrom,
  note
}) => {
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    isDesktop,
    serverSnapshot
  );

  return (
    <section>
      {(eyebrow || heading || intro) && (
        <div className="mb-8 max-w-2xl">
          {eyebrow && (
            <p className="text-sm font-semibold tracking-[0.14em] text-core-link uppercase">
              {eyebrow}
            </p>
          )}
          {heading && (
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-core-headline">
              {heading}
            </h2>
          )}
          {intro && (
            <p className="mt-3.5 text-base leading-relaxed whitespace-pre-line text-muted-foreground">
              <InlineText text={intro} />
            </p>
          )}
        </div>
      )}

      {/* The same tinted bar the block gallery puts above a live example, for
        the same reason: what is below it is the thing itself */}
      {note && (
        <p className="rounded-t-xl border border-b-0 border-core-link/20 bg-core-link/10 px-4 py-2.5 text-sm text-foreground">
          <span className="mr-2 inline-block size-2 rounded-full bg-core-link align-middle" />
          {note}
        </p>
      )}

      {/* Framed rather than full-screen: in the admin the studio owns the
        viewport, here it sits in a page that has its own theme around it */}
      <div
        className={`overflow-hidden border border-border bg-background ${
          note ? 'rounded-b-xl' : 'rounded-xl'
        }`}
      >
        {desktop ? (
          <Suspense fallback={<Loading />}>
            <ThemeStudioEmbed startFrom={startFrom} />
          </Suspense>
        ) : (
          <>
            <p className="px-6 py-16 text-center text-sm text-muted-foreground lg:hidden">
              The theme studio is built for a desktop screen. Open this page on
              one to try it.
            </p>
            <div className="hidden lg:block">
              <Loading />
            </div>
          </>
        )}
      </div>
    </section>
  );
};
