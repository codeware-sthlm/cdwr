import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
import { PlusIcon, StarIcon } from '@heroicons/react/24/outline';
import { StarIcon as StarSolidIcon } from '@heroicons/react/24/solid';

import { Sparkline } from './sparkline';
import type { IconComponent, LinkComponent } from './types';

export type CollectionCardProps = {
  /** Collection list view. The whole card navigates here. */
  href: string;
  /**
   * Create view for the collection ("New" button). Omit to hide the button —
   * e.g. when the user can't create, or for global (single-doc) collections.
   */
  createHref?: string;
  label: string;
  description?: string;
  /** Footer info, e.g. `12 items` or `Open to edit`. */
  countLabel: string;
  /** Localized "New" button text. Only rendered alongside `createHref`. */
  newLabel?: string;
  icon: IconComponent;
  linkComponent?: LinkComponent;
  /** Whether the collection is starred for the sidebar. */
  starred?: boolean;
  /** Star toggle handler. Omit to hide the star. */
  onStarredChange?: (starred: boolean) => void;
  /** Localized label for the star toggle, e.g. `Show in sidebar`. */
  starLabel?: string;
  /**
   * Edits per day, oldest first and today last. Shows a sparkline in the
   * footer, also when every count is zero. Omit to hide it.
   */
  activity?: readonly number[];
  /** Footer text beside the sparkline, e.g. `4 edits this week`. */
  activityLabel?: string;
  /**
   * The sparkline's label for assistive tech, e.g. `Edits per day, last 14
   * days`. Falls back to `activityLabel`.
   */
  activityAriaLabel?: string;
};

/**
 * Collection overview card. Uses the stretched-link pattern: the title link
 * covers the whole card (no nested anchors) while the "New" button stays
 * independently clickable above it via `z-10`, as is the star toggle.
 */
export function CollectionCard({
  href,
  createHref,
  label,
  description,
  countLabel,
  newLabel,
  icon: Icon,
  linkComponent: LinkComp = 'a',
  starred = false,
  onStarredChange,
  starLabel,
  activity,
  activityLabel,
  activityAriaLabel
}: CollectionCardProps) {
  return (
    <Card variant="bordered" interactive className="relative h-full gap-3 py-4">
      <CardHeader className="flex flex-row items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent">
          <Icon className="text-link size-5" aria-hidden />
        </div>
        <CardTitle className="text-sm leading-snug font-semibold">
          <LinkComp
            href={href}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {label}
          </LinkComp>
        </CardTitle>
        {onStarredChange && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="relative z-10 ml-auto shrink-0"
            aria-pressed={starred}
            aria-label={starLabel}
            title={starLabel}
            onClick={() => onStarredChange(!starred)}
          >
            {starred ? (
              <StarSolidIcon className="text-link" aria-hidden />
            ) : (
              <StarIcon aria-hidden />
            )}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex-1">
        {description && (
          <p className="text-xs leading-normal text-muted-foreground">
            {description}
          </p>
        )}
      </CardContent>
      <CardFooter className="justify-between py-3">
        {activity ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-xs text-muted-foreground">
              {countLabel}
            </span>
            <Sparkline
              values={activity}
              label={activityAriaLabel ?? activityLabel ?? ''}
              className="h-4 w-12 shrink-0 text-muted-foreground"
            />
            {activityLabel && (
              <span className="truncate text-xs text-muted-foreground">
                {activityLabel}
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{countLabel}</span>
        )}
        {createHref && (
          <Button asChild variant="brand" size="sm" className="relative z-10">
            <LinkComp href={createHref}>
              <PlusIcon aria-hidden />
              {newLabel}
            </LinkComp>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
