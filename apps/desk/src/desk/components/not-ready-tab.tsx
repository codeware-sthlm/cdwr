import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Table,
  TableBody,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { CircleCheck } from 'lucide-react';
import type { KeyboardEvent } from 'react';

import type { ChatThreadRow } from '../../supabase';
import type { PrCommandState } from '../commands';
import type { NotReadyCard, NotReadyOrder } from '../view/deck';
import type { Press } from '../view/needs-buttons';

import { DeckCard, agesOf } from './deck-card';
import { type DeskColumn, cells, heads } from './desk-table';
import { DetailPane } from './detail-pane';
import { DeckMoves, LaterFold, type NotReadyActions } from './not-ready-page';
import { Loading, Nothing } from './states';

// The desktop's Queue › Not ready tab: the phone's deck as a table in deck order, with why each
// ticket comes first, and a pane with the same moves (Ready, Later, Sharpen, Ask, Dismiss). The
// moves send the deck's own commands, so the scheduler applies them as it does the phone's.

/** What the tab needs beside the queue's own props */
export type NotReadyTabProps = {
  deck: NotReadyOrder;
  /** The deck's own rows (put off, pile) have been read */
  deckLoaded: boolean;
  /** The control token is set, so a move can be sent */
  can: boolean;
  /** Each ticket's newest Ready command */
  readyStates: ReadonlyMap<string, PrCommandState>;
  sending: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  actions: NotReadyActions;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
};

type CardRow = { card: NotReadyCard; n: number };

const COLUMNS = (now: Date): DeskColumn<CardRow>[] => [
  {
    key: 'n',
    label: '#',
    cellClassName: 'w-px font-mono text-xs text-muted-foreground',
    cell: ({ n }) => n
  },
  {
    key: 'why',
    label: 'Why first',
    hideBelow: 'xl',
    cellClassName: 'text-xs whitespace-nowrap text-warn-text',
    cell: ({ card }) => card.whyFirst
  },
  {
    key: 'ticket',
    label: 'Ticket',
    cellClassName: 'font-mono font-semibold',
    cell: ({ card }) => card.ticket
  },
  {
    key: 'title',
    label: 'Title',
    // The minimum sits on the cell: max-w-0 drops a child's minimum
    cellClassName: 'w-full max-w-0 min-w-32',
    cell: ({ card }) => (
      <>
        <div className="truncate">{card.title}</div>
        <div className="truncate text-xs text-muted-foreground @xl:hidden">
          {card.whyFirst}
        </div>
      </>
    )
  },
  {
    key: 'age',
    label: 'Age',
    hideBelow: '3xl',
    cellClassName: 'font-mono text-xs whitespace-nowrap text-muted-foreground',
    cell: ({ card }) => agesOf(card, now)
  }
];

/** The deck's cards, the ones moved this visit left out */
export const cardsLeft = (
  deck: NotReadyOrder,
  moved: ReadonlySet<string>
): NotReadyCard[] => deck.cards.filter((c) => !moved.has(c.ticket));

/** The table of the deck's cards in deck order, and the put-off tickets folded below */
export const NotReadyTable = ({
  cards,
  later,
  loaded,
  now,
  selected,
  can,
  sending,
  onSelect,
  onClear
}: {
  cards: readonly NotReadyCard[];
  later: NotReadyOrder['later'];
  /** The queue view has been read */
  loaded: boolean;
  now: Date;
  selected: string | null;
  can: boolean;
  sending: ReadonlySet<string>;
  onSelect: (ticket: string) => void;
  onClear: (ticket: string) => void;
}) => {
  const columns = COLUMNS(now);
  return (
    <>
      <Card className="gap-0 py-0 ring-border">
        {!loaded ? (
          <Loading />
        ) : cards.length ? (
          <Table label="Not ready">
            <TableHeader>
              <TableRow>{heads(columns)}</TableRow>
            </TableHeader>
            <TableBody>
              {cards.map((card, i) => {
                const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
                  if (
                    e.target === e.currentTarget &&
                    (e.key === 'Enter' || e.key === ' ')
                  ) {
                    e.preventDefault();
                    onSelect(card.ticket);
                  }
                };
                const on = selected === card.ticket;
                return (
                  <TableRow
                    key={card.ticket}
                    id={`queue-row-${card.ticket}`}
                    tabIndex={0}
                    className="cursor-pointer"
                    data-ticket={card.ticket}
                    data-bucket={card.bucket}
                    data-state={on ? 'selected' : undefined}
                    aria-current={on ? 'true' : undefined}
                    onClick={() => onSelect(card.ticket)}
                    onKeyDown={key}
                  >
                    {cells(columns, { card, n: i + 1 })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <Nothing
            title="No ticket waits for a decision"
            icon={<CircleCheck />}
          />
        )}
      </Card>
      <LaterFold later={later} can={can} sending={sending} onClear={onClear} />
    </>
  );
};

/** The pane of a card on the deck: the card and its moves */
export const NotReadyPane = ({
  card,
  now,
  props,
  onPress,
  onMoved,
  onClose
}: {
  card: NotReadyCard;
  now: Date;
  props: NotReadyTabProps;
  onPress: (press: Press) => void;
  /** A move the function took: the next card opens */
  onMoved: (ticket: string) => void;
  onClose: () => void;
}) => (
  <DetailPane
    label={`Not ready ${card.ticket}`}
    header={
      <>
        <span className="font-mono text-xs font-semibold">{card.ticket}</span>
        <span className="text-xs text-muted-foreground">
          {agesOf(card, now)}
        </span>
      </>
    }
    title={card.title}
    onClose={onClose}
  >
    <DeckCard
      key={card.ticket}
      card={card}
      now={now}
      threads={props.threads}
      onPress={onPress}
      heading={false}
      moves={
        <DeckMoves
          key={card.ticket}
          card={card}
          now={now}
          can={props.can}
          sending={props.sending}
          readyState={props.readyStates.get(card.ticket)}
          notes={props.notes}
          actions={props.actions}
          onMoved={onMoved}
          browse={false}
        />
      }
    />
  </DetailPane>
);
