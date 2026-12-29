import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Card, CardContent } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent } from 'react';

import type { ChatThreadRow } from '../../supabase';
import { NONE } from '../format';
import type { Model } from '../model';
import { type DeskState, bucketsLoaded } from '../state';
import type { Press } from '../view/needs-buttons';
import { type BoardColumn, type QueueRow, boardColumns } from '../view/queue';

import { CardChat } from './card-chat';
import { Loading } from './states';
import { PrMark, StatusBadge } from './status-badge';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  /** Opens the pane of a ticket */
  onSelect: (ticket: string) => void;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
};

const EMPTY_TEXT: Record<BoardColumn, string> = {
  ready: 'Nothing ready',
  planning: 'Nothing planned',
  implementing: 'Nothing in work',
  review: 'Nothing in review',
  input: 'Nothing waits on Håkan'
};

const TicketCard = ({
  r,
  selected,
  onSelect,
  threads,
  onPress
}: {
  r: QueueRow;
  selected: boolean;
  onSelect: (ticket: string) => void;
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
}) => {
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.ticket);
    }
  };
  return (
    <Card
      id={`queue-row-${r.ticket}`}
      // A group, not a button: the card may hold the chat icon, and a button may not
      role="group"
      aria-label={r.ticket}
      tabIndex={0}
      className={cn(
        'cursor-pointer gap-0 py-3 ring-border hover:bg-muted/50',
        selected && 'bg-muted'
      )}
      data-ticket={r.ticket}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        // The chat icon opens the chat, not the pane
        if (e.target instanceof Element && e.target.closest('a, button'))
          return;
        onSelect(r.ticket);
      }}
      onKeyDown={key}
    >
      <CardContent className="flex flex-col gap-2 px-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold">{r.ticket}</span>
          <span className="flex min-w-0 items-center gap-1">
            {r.pr ? <PrMark number={r.pr.number} tone={r.pr.tone} /> : null}
            <CardChat id={r.ticket} threads={threads} onPress={onPress} />
          </span>
        </div>
        <div className="line-clamp-3 text-sm wrap-anywhere">{r.title}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <StatusBadge tone={r.status.tone}>{r.status.label}</StatusBadge>
          {r.host ? <span>{r.host}</span> : null}
          <span className="ml-auto font-mono">
            {r.ageMs === null ? NONE : shortAge(r.ageMs / 6e4)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
};

/** The Queue page's Board: a column per Agent state, a card per open ticket in it. A strip to swipe on a phone, side by side on a wide screen */
export const QueueBoard = ({
  m,
  state,
  now,
  onSelect,
  threads,
  onPress
}: Props) => {
  if (!bucketsLoaded(state.data)) return <Loading />;
  const columns = boardColumns(m, state.details, now);
  // The strip is a tab stop of its own only when no card is, so it still scrolls from the keyboard
  const bare = columns.every((c) => c.rows.length === 0);
  return (
    <div
      role="region"
      aria-label="Board"
      tabIndex={bare ? 0 : undefined}
      className={cn(
        'flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto rounded-md xl:snap-none',
        bare &&
          'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring'
      )}
      data-board
    >
      {columns.map(({ column, title, rows }) => (
        <section
          key={column}
          aria-label={title}
          data-column={column}
          className="flex min-w-0 shrink-0 basis-5/6 snap-start flex-col gap-2 rounded-lg bg-muted/40 p-2 sm:basis-2/5 xl:flex-1 xl:shrink xl:basis-0"
        >
          <h3 className="flex items-center gap-2 px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {title}
            <Badge variant="muted" className="font-mono">
              {rows.length}
            </Badge>
          </h3>
          {rows.length ? (
            <ul className="flex flex-col gap-2">
              {rows.map((r) => (
                <li key={r.ticket}>
                  <TicketCard
                    r={r}
                    selected={state.ui.queueTicket === r.ticket}
                    onSelect={onSelect}
                    threads={threads}
                    onPress={onPress}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 py-4 text-sm text-muted-foreground">
              {EMPTY_TEXT[column]}
            </p>
          )}
        </section>
      ))}
    </div>
  );
};
