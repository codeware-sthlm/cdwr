'use client';

import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
import { t } from '@codeware/shared/util/i18n';
import type {
  Tour,
  ToursBlock as ToursBlockProps
} from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import { CalendarIcon, ClockIcon } from 'lucide-react';

import { usePayload } from '../../providers/PayloadProvider';
import { interactiveSurface } from '../../utils/interactive-surface';
import { handleAsRoute } from '../../utils/internal-link';
import { ListingThumbnail } from '../../utils/ListingThumbnail';
import {
  formatPrice,
  formatTourDate,
  resolveTourHero
} from '../../utils/tour-format';

type Props = ToursBlockProps & {
  /**
   * Pre-fetched tours to render.
   * The app is responsible for fetching these server-side.
   */
  tours: Array<Tour>;
};

/** At or below this many seats left, the card says how many */
const FEW_SEATS_LEFT = 5;

type CardBadge = {
  label: string;
  variant: 'secondary' | 'outline';
};

/**
 * A tour that will only queue you is worth knowing before clicking in and
 * filling out a form — and a queue is not the same as sold out. Short of
 * either, a tour with few seats left says so, as a hint rather than a state.
 */
const cardBadge = (tour: Tour, locale: string): CardBadge | null => {
  if (tour.signupsFull) {
    return { label: t(locale, 'tours.badgeFull'), variant: 'secondary' };
  }
  if (tour.signupsQueueOnly) {
    return { label: t(locale, 'tours.badgeQueue'), variant: 'secondary' };
  }
  const seatsLeft = tour.seatsLeft;
  // Seats on a tour closed to signups can't be taken, so they aren't offered
  if (
    !tour.signupsClosed &&
    typeof seatsLeft === 'number' &&
    seatsLeft >= 1 &&
    seatsLeft <= FEW_SEATS_LEFT
  ) {
    return {
      label:
        seatsLeft === 1
          ? t(locale, 'tourSignup.seatsLeftOne')
          : t(locale, 'tourSignup.seatsLeft', { count: String(seatsLeft) }),
      variant: 'outline'
    };
  }
  return null;
};

/**
 * Renders a listing of tours as cards.
 *
 * Tours are pre-fetched server-side and passed in via the `tours` prop.
 * The block is configured via the Payload `tours` block fields (title, description, limit).
 *
 * The card is one link end to end — the title anchor is stretched over the whole
 * card — so there is a single focal point per card and the facts below stay quiet.
 */
export function ToursBlock({ title, description, tours }: Props) {
  const { locale, localizePath, navigate } = usePayload();

  if (!tours.length) {
    return null;
  }

  return (
    <section>
      <header className="max-w-2xl">
        <h1 className="text-4xl font-bold tracking-tight text-core-headline sm:text-5xl">
          {title}
        </h1>
        {description && (
          <p className="mt-6 text-base text-muted-foreground">{description}</p>
        )}
      </header>
      <div className="mt-12 grid grid-cols-1 gap-6 sm:mt-16 sm:grid-cols-2 lg:grid-cols-3">
        {tours.map((tour) => {
          const heroImage = resolveTourHero(tour.heroImage);
          const badge = cardBadge(tour, locale);

          return (
            <Card
              key={tour.id}
              className={cn(
                'group/tour relative h-full',
                interactiveSurface(),
                heroImage && 'pt-0'
              )}
            >
              {heroImage && (
                // Square where the image meets the card body; `ImageBlock`
                // rounds every corner at the same specificity, hence `!`
                <ListingThumbnail
                  media={heroImage}
                  displayWidths={{ narrow: 640, sm: 400 }}
                  className="[&_img]:rounded-b-none!"
                />
              )}
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold tracking-[0.14em] text-core-link uppercase">
                    {tour.destination}
                  </p>
                  {badge && (
                    <Badge variant={badge.variant} className="shrink-0">
                      {badge.label}
                    </Badge>
                  )}
                </div>
                <CardTitle className="text-base font-semibold text-core-headline">
                  <a
                    href={localizePath(`/tours/${tour.slug}`)}
                    onClick={(e) => {
                      if (!handleAsRoute(e)) return;
                      navigate(localizePath(`/tours/${tour.slug}`));
                    }}
                    // Stretched over the card so the whole card is the hit area,
                    // while the anchor stays the single focusable element
                    className="group-hover/tour:underline after:absolute after:inset-0 after:rounded-xl focus-visible:outline-hidden"
                  >
                    {tour.title}
                  </a>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex-1">
                <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                  {tour.summary}
                </p>
              </CardContent>
              <CardFooter className="justify-between gap-4">
                <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <CalendarIcon
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    {formatTourDate(tour.departureDate, locale) ||
                      tour.departureNote ||
                      t(locale, 'tours.datesToBeConfirmed')}
                  </span>
                  {tour.duration && (
                    <span className="flex items-center gap-1.5">
                      <ClockIcon
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      {tour.duration}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium text-card-foreground">
                    {formatPrice(tour.price, tour.currency, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(locale, 'tours.perPerson')}
                  </p>
                </div>
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
