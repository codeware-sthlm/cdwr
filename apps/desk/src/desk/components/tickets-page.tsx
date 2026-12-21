import { cn } from '@codeware/shared/util/ui';
import type { ReactNode } from 'react';

import { PaneList, PaneRow } from './detail-pane';

type Props = {
  /** The ticket tree, with its Review panel and filters */
  tree: ReactNode;
  /** The pane of the selected ticket; drawn beside the tree, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

/** The Tickets page: every open ticket in its tree, and the pane of the selected one beside it */
export const TicketsPage = ({ tree, pane }: Props) => (
  <PaneRow>
    <PaneList
      className={cn(
        'gap-3',
        // A pane takes the whole page on a screen too narrow to hold both
        pane !== null && 'max-xl:hidden'
      )}
    >
      {tree}
    </PaneList>
    {pane}
  </PaneRow>
);
