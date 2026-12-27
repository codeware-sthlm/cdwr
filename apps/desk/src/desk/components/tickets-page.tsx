import { cn } from '@codeware/shared/util/ui';
import type { ReactNode } from 'react';

import { PaneList, PaneRow } from './detail-pane';
import { PHONE, useMedia } from './sheet';

type Props = {
  /** The ticket tree, with its Review panel and filters; drawn only where the tree is */
  tree: () => ReactNode;
  /** The phone's list of tickets, in place of the tree; drawn only on a phone */
  phoneList: () => ReactNode;
  /** The pane of the selected ticket; drawn beside the tree, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

/**
 * The Tickets page: every open ticket in its tree, and the pane of the selected one beside it. On
 * a phone the tree gives way to the phone's list, and the pane takes the whole page.
 */
export const TicketsPage = ({ tree, phoneList, pane }: Props) => {
  const phone = useMedia(PHONE);
  if (phone)
    return pane !== null ? (
      <PaneRow>{pane}</PaneRow>
    ) : (
      <PaneList className="gap-3">{phoneList()}</PaneList>
    );
  return (
    <PaneRow>
      <PaneList
        className={cn(
          'gap-3',
          // A pane takes the whole page on a screen too narrow to hold both
          pane !== null && 'max-xl:hidden'
        )}
      >
        {tree()}
      </PaneList>
      {pane}
    </PaneRow>
  );
};
