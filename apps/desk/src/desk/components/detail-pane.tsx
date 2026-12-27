import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { cn } from '@codeware/shared/util/ui';
import { ArrowLeft, X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { PANE_TITLE } from '../constants';
import { PAGE_TARGET, type View } from '../state';

import { PHONE, useMedia } from './sheet';

type Props = {
  /** What the pane is, for assistive tech: `Ticket COD-3` */
  label: string;
  /** The line of ids and badges above the title */
  header: ReactNode;
  title: string;
  /** The ⋯ menu, at the end of the header line */
  menu?: ReactNode;
  /** The row of buttons under the title; none draws no row */
  actions?: ReactNode;
  /** Clears what the pane shows: the close button on a wide screen, the back button on a narrow one */
  onClose: () => void;
  /** The pane's sections, as cards */
  children: ReactNode;
};

/**
 * Whether a page lays out a list with a pane beside it. On a wide screen such a page is bounded
 * by the screen whether a pane is open or not, so the list keeps its scroll when one opens; any
 * other page grows and the document scrolls
 */
export const panePage = (view: View): boolean =>
  [
    'queue',
    'cinema',
    'chat',
    'tickets',
    'refinement',
    'sites',
    'agent',
    'sentry',
    'guard',
    'activity'
  ].includes(PAGE_TARGET[view].surface);

/**
 * A column between the shell's content area and a pane's row; on a wide screen it passes the
 * height on, so the row fills what is left of the screen
 */
export const PageColumn = ({
  as: Tag = 'div',
  className,
  ...props
}: ComponentProps<'div'> & { as?: 'div' | 'main' }) => (
  <Tag
    {...props}
    className={cn(
      'flex flex-col gap-3 md:gap-4',
      'xl:min-h-0 xl:flex-1',
      className
    )}
  />
);

/**
 * The row of a list and its pane; on a wide screen as tall as what is left of the screen, but
 * never so short that what sits above it squeezes the list and the pane away: the content area
 * scrolls then
 */
export const PaneRow = ({ className, ...props }: ComponentProps<'div'>) => (
  <div
    {...props}
    className={cn('flex min-w-0 gap-4 xl:min-h-96 xl:flex-1', className)}
  />
);

/**
 * The list beside a pane; on a wide screen it scrolls on its own. A size container, so its
 * tables hide columns by the list's own width (`@max-3xl:hidden`), which an open pane narrows
 * on a screen that is still wide. Scrolling on its own: its children keep their height, or the
 * column would squeeze its cards to fit instead of scrolling; the inset keeps the rings and
 * focus outlines of what touches the edges inside the clip
 */
export const PaneList = ({ className, ...props }: ComponentProps<'div'>) => (
  <div
    {...props}
    className={cn(
      '@container flex min-w-0 flex-1 flex-col',
      'xl:-m-1 xl:overflow-y-auto xl:p-1 xl:*:shrink-0',
      className
    )}
  />
);

/**
 * A detail beside a list: a column of its own on a wide screen, as tall as the row and
 * scrolling on its own, and the whole page on a narrow one, with a button back to the list
 */
export const DetailPane = ({
  label,
  header,
  title,
  menu,
  actions,
  onClose,
  children
}: Props) => {
  // On a phone the pane is a page of its own: the back button says where it goes
  const phone = useMedia(PHONE);
  return (
    <aside
      aria-label={label}
      className="flex w-full min-w-0 flex-col gap-4 xl:-m-1 xl:w-96 xl:flex-none xl:overflow-y-auto xl:p-1 xl:*:shrink-0"
    >
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size={phone ? 'default' : 'icon-sm'}
            className="xl:hidden"
            aria-label="Back to the list"
            data-pane="back"
            onClick={onClose}
          >
            <ArrowLeft />
            {phone ? 'Back to the list' : null}
          </Button>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {header}
          </div>
          {menu}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="max-xl:hidden"
            aria-label="Close pane"
            data-pane="close"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
        <h2
          id={PANE_TITLE}
          tabIndex={-1}
          className="text-base leading-snug font-semibold outline-none"
        >
          {title}
        </h2>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </aside>
  );
};
