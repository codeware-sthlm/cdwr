import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@codeware/shared/ui/shadcn/components/tooltip';
import { cn } from '@codeware/shared/util/ui';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';

import { StatusBadge } from './status-badge';
import type { IconComponent, LinkComponent } from './types';

export type DocRowProps = {
  href: string;
  title: string;
  /** Pre-composed meta line, e.g. `Posts · 12 min ago`. */
  meta: string;
  icon: IconComponent;
  badgeLabel?: string;
  linkComponent?: LinkComponent;
} & (
  | {
      /** The live page on the site; adds a button that opens it in a new tab. */
      siteHref: string | undefined;
      /** Tooltip and accessible name of the site button, its only name. */
      siteLabel: string;
    }
  | { siteHref?: never; siteLabel?: never }
);

/** Compact linked row for activity and draft lists. */
export function DocRow({
  href,
  title,
  meta,
  icon: Icon,
  badgeLabel,
  linkComponent: LinkComp = 'a',
  siteHref,
  siteLabel
}: DocRowProps) {
  const link = (
    <LinkComp
      href={href}
      className={cn(
        'flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
        siteHref && 'min-w-0 flex-1'
      )}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent">
        <Icon className="text-link size-4" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{meta}</p>
      </div>
      {badgeLabel && <StatusBadge label={badgeLabel} />}
    </LinkComp>
  );

  if (!siteHref) {
    return link;
  }

  // A sibling of the row link, never inside it: anchors don't nest
  return (
    <div className="flex items-center gap-1">
      {link}
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="shrink-0" asChild>
              <a
                href={siteHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={siteLabel}
              >
                <ArrowTopRightOnSquareIcon className="size-4" aria-hidden />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{siteLabel}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}
