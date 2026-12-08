import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
import { cn } from '@codeware/shared/util/ui';
import type { ReactNode } from 'react';

// The desk's two stand-ins for a list or figure: Nothing once the data is read and empty, Loading before the first read.
// Neither draws a frame of its own; they sit in the card or panel the caller already has

/** A list or figure that was read and holds nothing */
export const Nothing = ({
  title,
  icon,
  action,
  className,
  children
}: {
  title: string;
  /** Classes on the block, such as the rule a card draws under its header */
  className?: string;
  /** A lucide icon, shown in a muted square above the title */
  icon?: ReactNode;
  /** A control under the text, such as a button that fetches the data */
  action?: ReactNode;
  /** A muted line under the title */
  children?: ReactNode;
}) => (
  <Empty className={cn('py-8', className)} data-nothing>
    <EmptyHeader>
      {icon ? <EmptyMedia variant="icon">{icon}</EmptyMedia> : null}
      <EmptyTitle>{title}</EmptyTitle>
      {children ? <EmptyDescription>{children}</EmptyDescription> : null}
    </EmptyHeader>
    {action ? <EmptyContent>{action}</EmptyContent> : null}
  </Empty>
);

/** Data not read yet: one muted line, announced politely */
export const Loading = ({
  label = 'Loading…',
  className
}: {
  label?: string;
  /** Classes on the line, as on Nothing */
  className?: string;
}) => (
  <p
    role="status"
    aria-live="polite"
    className={cn('text-muted-foreground px-4 py-6 text-sm', className)}
    data-loading
  >
    {label}
  </p>
);
