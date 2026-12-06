import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { ArrowLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';

import { PANE_TITLE } from '../constants';

type Props = {
  /** What the pane is, for assistive tech: `Ticket COD-3` */
  label: string;
  /** The line of ids and badges above the title */
  header: ReactNode;
  title: string;
  /** The row of buttons under the title */
  actions: ReactNode;
  /** Clears what the pane shows: the close button on a wide screen, the back button on a narrow one */
  onClose: () => void;
  /** The pane's sections, as cards */
  children: ReactNode;
};

/**
 * A detail beside a list: a column of its own on a wide screen, scrolling on its own, and the
 * whole page on a narrow one, with a button back to the list
 */
export const DetailPane = ({
  label,
  header,
  title,
  actions,
  onClose,
  children
}: Props) => (
  <aside
    aria-label={label}
    className="xl:max-h-pane flex w-full min-w-0 flex-col gap-4 xl:sticky xl:top-18 xl:w-96 xl:flex-none xl:overflow-y-auto"
  >
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="xl:hidden"
          aria-label="Back to the list"
          data-pane="back"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {header}
        </div>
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
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
    {children}
  </aside>
);
