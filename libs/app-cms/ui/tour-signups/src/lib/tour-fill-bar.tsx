import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { cn } from '@codeware/shared/util/ui';

export type TourFillBarProps = {
  /** People holding a seat */
  booked: number;
  /** Seats the tour has, or `null` when it takes anyone */
  maxCustomers?: number | null;
  /**
   * People on the waiting list: always written out, and when the tour is full
   * also drawn as a row of dots past the bar
   */
  waiting?: number;
  /** Localized labels; the component formats no copy of its own */
  labels: {
    full: string;
    overbooked: string;
    /** Takes the waiting count, e.g. `+3 waiting` */
    waiting: (count: number) => string;
    /** Screen reader summary, e.g. `12 of 20 places taken` */
    summary: string;
  };
  /** Compact enough for a list cell; the default suits a page */
  size?: 'sm' | 'md';
};

/** Dots that fit in half a track of each size, the longest the queue draws */
const maxQueueDots = { sm: 4, md: 8 } as const;

/**
 * How full a tour is: a bar, the numbers beside it, and the awkward states.
 *
 * A bar rather than a pie because this has to survive a list cell — at that
 * size an angle is unreadable, while a bar keeps its meaning at 60 pixels
 * wide. It also has to be honest about the two states a naive fraction hides:
 * a tour can be **overbooked** past its maximum (the guide's call when
 * promoting), and it can be full while people wait behind it.
 *
 * The waiting list draws as a row of dots past the bar, one per person, so
 * demand beyond capacity shows at a glance. It stops at half the track's
 * length, and a longer queue keeps its count written out.
 *
 * With no maximum set there is nothing to be a fraction of, so it shows the
 * headcount alone rather than implying a limit that does not exist.
 */
export function TourFillBar({
  booked,
  maxCustomers,
  waiting = 0,
  labels,
  size = 'md'
}: TourFillBarProps) {
  const hasLimit = typeof maxCustomers === 'number' && maxCustomers > 0;
  const ratio = hasLimit ? booked / maxCustomers : 0;
  const overbooked = hasLimit && booked > maxCustomers;
  const full = hasLimit && booked >= maxCustomers;

  // Demand past capacity only: a tour with free seats has no queue to draw
  const showQueue = full && waiting > 0;
  const queueDots = showQueue ? Math.min(waiting, maxQueueDots[size]) : 0;
  // Every waiting person has a dot, so the text can go to screen readers
  const queueDrawn = showQueue && waiting <= maxQueueDots[size];

  const tone = overbooked ? 'bg-destructive' : full ? 'bg-primary' : 'bg-link';

  return (
    <div className="flex w-full items-center justify-start gap-2 text-left">
      {hasLimit && (
        <div
          className={cn(
            'relative shrink-0',
            size === 'sm' ? 'h-1.5 w-16' : 'h-2 w-40',
            // Room for the longest queue, which hangs past the track's end
            showQueue && (size === 'sm' ? 'mr-8' : 'mr-20')
          )}
        >
          <div
            className="relative h-full w-full overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={labels.summary}
          >
            <div
              className={cn('h-full rounded-full transition-[width]', tone)}
              // Clamped so an overbooked tour fills the bar rather than
              // overflowing it — the count and the badge carry the excess
              style={{ width: `${Math.min(ratio, 1) * 100}%` }}
            />
          </div>
          {showQueue && (
            <div
              className="absolute top-0 left-full ml-0.5 flex gap-0.5"
              title={labels.waiting(waiting)}
              aria-hidden
            >
              {Array.from({ length: queueDots }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    'shrink-0 rounded-full bg-muted-foreground',
                    size === 'sm' ? 'size-1.5' : 'size-2'
                  )}
                />
              ))}
            </div>
          )}
        </div>
      )}
      <span
        className={cn(
          // The count is the number the guide actually reads; the bar is
          // context, so it does not shrink below the table's own text size
          'shrink-0 text-sm tabular-nums',
          overbooked ? 'font-medium text-destructive-subtle' : undefined
        )}
      >
        {hasLimit ? `${booked} / ${maxCustomers}` : booked}
      </span>
      {overbooked && <Badge variant="destructive">{labels.overbooked}</Badge>}
      {full && !overbooked && <Badge variant="secondary">{labels.full}</Badge>}
      {waiting > 0 && (
        <span
          className={cn(
            'shrink-0 text-xs text-muted-foreground',
            queueDrawn && size === 'sm' ? 'sr-only' : undefined
          )}
        >
          {labels.waiting(waiting)}
        </span>
      )}
    </div>
  );
}
