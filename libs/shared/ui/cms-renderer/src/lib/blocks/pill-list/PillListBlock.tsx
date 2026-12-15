import { TechIcon } from '@codeware/shared/ui/primitives';
import type { PillListBlock as PillListBlockProps } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';

import { brandColourMark } from '../../utils/brand-colour-mark';
import { InlineText } from '../../utils/InlineText';
import { interactiveSurface } from '../../utils/interactive-surface';
import { OwnLogo } from '../../utils/OwnLogo';

type Pill = NonNullable<PillListBlockProps['items']>[number];

/** The mark from the platform's list, else the tenant's own, else nothing */
function PillLogo({ pill, brand }: { pill: Pill; brand: boolean }) {
  const mark = pill.icon ? (
    <TechIcon brand={pill.icon} followText={brand} className="size-4" />
  ) : (
    <OwnLogo logo={pill.logo} size={16} />
  );

  // The site's colour reaches a logo's own fills only by forcing them
  return brand ? (
    <span className={cn('inline-flex text-core-link', brandColourMark())}>
      {mark}
    </span>
  ) : (
    mark
  );
}

/**
 * Pill list block — labelled pills with optional links and logos.
 *
 * Draws no surface of its own: a band behind it is the block's `band` setting,
 * which the renderer draws for every block alike.
 */
export const PillListBlock: React.FC<PillListBlockProps> = ({
  eyebrow,
  heading,
  intro,
  logoColor,
  items
}) => {
  if (!items?.length) return null;

  const brand = logoColor === 'brand';

  return (
    <section>
      <div className="mb-9 max-w-xl">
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

      {/* Each pill carries its own surface: in some themes the border is the
          very colour of a subtle band, and a pill made of border alone
          disappears into it */}
      <div className="flex flex-wrap gap-2">
        {items.map((item, i) =>
          item.url ? (
            <a
              key={i}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className={cn(
                'inline-flex items-center gap-2 rounded-full px-3 py-1 font-mono text-sm text-foreground shadow-xs',
                interactiveSurface({ shape: 'pill' })
              )}
            >
              <PillLogo pill={item} brand={brand} />
              {item.label}
            </a>
          ) : (
            <span
              key={i}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 font-mono text-sm text-foreground shadow-xs"
            >
              <PillLogo pill={item} brand={brand} />
              {item.label}
            </span>
          )
        )}
      </div>
    </section>
  );
};
