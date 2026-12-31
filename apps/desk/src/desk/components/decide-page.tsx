import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Trash2 } from 'lucide-react';
import type { ComponentProps } from 'react';

import { NONE } from '../format';
import type { DecideRow, FlowTarget } from '../view/overview-flow';

import { NotReadyPage } from './not-ready-page';

// The phone's Decide page: what waits for a decision as chips on top, the Not ready deck under
// them, and the Dismiss pile one tap away.

/** What waits for a decision, a chip each, opening where it is decided */
export const DecideChips = ({
  rows,
  onOpen
}: {
  rows: readonly DecideRow[];
  onOpen: (target: FlowTarget) => void;
}) => (
  <ul
    className="flex flex-wrap gap-2"
    aria-label="Decide when you have time"
    data-testid="decide-chips"
  >
    {rows.map((r) => (
      <li key={r.key}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          data-decide={r.key}
          onClick={() => onOpen(r.link)}
        >
          <span className="font-mono font-semibold">
            {r.count === null ? NONE : r.count}
          </span>
          <span>{r.title}</span>
          {r.changed ? (
            <span className="text-xs font-normal text-muted-foreground">
              {r.changed} changed today
            </span>
          ) : null}
        </Button>
      </li>
    ))}
  </ul>
);

type Props = ComponentProps<typeof NotReadyPage> & {
  /** The Decide rows the phone can open */
  decide: readonly DecideRow[];
  onOpenDecide: (target: FlowTarget) => void;
  /** The tickets on the Dismiss pile; null while the deck's rows are unread */
  pile: number | null;
  onPile: () => void;
};

/** The Decide page: the chips, the Not ready deck and the way to the Dismiss pile */
export const DecidePage = ({
  decide,
  onOpenDecide,
  pile,
  onPile,
  ...deck
}: Props) => (
  <div className="flex min-w-0 flex-col gap-4" data-testid="decide-page">
    {/* the deck is the phone's only Decide row and sits right here, so the chips are often none */}
    {decide.length > 0 ? (
      <DecideChips rows={decide} onOpen={onOpenDecide} />
    ) : null}
    <NotReadyPage {...deck} />
    <Button
      type="button"
      variant="outline"
      className="h-11 w-full justify-start gap-2"
      data-testid="decide-pile"
      onClick={onPile}
    >
      <Trash2 />
      Dismiss pile
      <span className="ml-auto font-mono text-xs text-muted-foreground">
        {pile === null ? NONE : pile}
      </span>
    </Button>
  </div>
);
