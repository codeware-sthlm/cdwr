import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight, ExternalLink, ListTree } from 'lucide-react';
import { useMemo } from 'react';

import type { DataFailure } from '../../data';
import type { ChatThreadRow } from '../../supabase';
import { LINEAR_WORKSPACE } from '../constants';
import type { Model } from '../model';
import type { DeskState, DoneList, TreeFilter } from '../state';
import type { Press } from '../view/needs-buttons';
import {
  type PhoneShow,
  type PhoneTicketRow,
  activeRows,
  phoneShowOf,
  phoneTicketRows
} from '../view/phone-tickets';

import { CardChat } from './card-chat';
import { DoneShell, finishedDate } from './queue-tree';
import { Nothing } from './states';
import { StatusBadge, prDot } from './status-badge';

type Props = {
  m: Model;
  details: DeskState['details'];
  filter: TreeFilter;
  onFilter: (filter: TreeFilter) => void;
  /** A row opens the pane of its ticket */
  onSelect: (ticket: string) => void;
  /** The Done list; null until the Done show was first asked for */
  done: DoneList | null;
  /** Why the last read of the Done list failed, if it did */
  doneError: DataFailure | undefined;
  /** Reads one Done window further back */
  onOlder: () => void;
  /** Reads the Done list again */
  onRetryDone: () => void;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
};

const SHOWS: readonly { show: PhoneShow; label: string }[] = [
  { show: 'open', label: 'Open' },
  { show: 'active', label: 'Active' },
  { show: 'done', label: 'Done' }
];

/** One ticket as a single tap target: its id and state, the title in two lines and the PR line */
const Row = ({
  row,
  onSelect,
  threads,
  onPress
}: {
  row: PhoneTicketRow;
  onSelect: (ticket: string) => void;
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
}) => (
  <li className="relative flex items-center">
    {row.depth === 1 ? (
      // The rail a sub-issue hangs on, joining the rows of one parent
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-5 border-l border-border"
      />
    ) : null}
    <button
      type="button"
      id={`tree-row-${row.id}`}
      data-ticket={row.id}
      data-depth={row.depth}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-3 py-3 pr-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        row.depth === 1 ? 'pl-9' : 'pl-4'
      )}
      onClick={() => onSelect(row.id)}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold">{row.id}</span>
          <StatusBadge tone={row.agentTone}>{row.agentState}</StatusBadge>
          {row.chip ? (
            <StatusBadge tone={row.chip.tone}>{row.chip.text}</StatusBadge>
          ) : null}
        </span>
        <span className="line-clamp-2 text-sm leading-snug font-semibold wrap-anywhere">
          {row.title}
        </span>
        <span
          data-line=""
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          {row.pr ? (
            <span className={prDot({ tone: row.pr.tone })} aria-hidden="true" />
          ) : (
            <span
              className="inline-block size-2 flex-none rounded-full border border-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span className={cn('truncate', row.pr && 'font-mono')}>
            {row.line}
          </span>
        </span>
      </span>
      <ChevronRight
        className="size-4 flex-none text-muted-foreground"
        aria-hidden="true"
      />
    </button>
    <CardChat
      id={row.id}
      threads={threads}
      onPress={onPress}
      className="mr-2"
    />
  </li>
);

/** The finished tickets the desk read, newest first, with a button for the window before */
const DoneRows = ({
  done,
  error,
  onSelect,
  onOlder,
  onRetry,
  threads,
  onPress
}: Pick<Props, 'done' | 'onSelect' | 'onOlder' | 'threads' | 'onPress'> & {
  error: DataFailure | undefined;
  onRetry: () => void;
}) => (
  <DoneShell
    phone
    done={done}
    error={error}
    onOlder={onOlder}
    onRetry={onRetry}
  >
    {(rows) => (
      <Card className="gap-0 overflow-hidden py-0 ring-border">
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.ticket} className="flex items-center">
              <button
                type="button"
                id={`tree-row-${r.ticket}`}
                data-ticket={r.ticket}
                className="flex min-w-0 flex-1 items-center gap-3 py-3 pr-3 pl-4 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => onSelect(r.ticket)}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">
                      {r.ticket}
                    </span>
                    <span
                      data-finished=""
                      className="font-mono text-xs text-muted-foreground"
                    >
                      {finishedDate(r.completedAt)}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-sm leading-snug font-semibold wrap-anywhere">
                    {r.title}
                  </span>
                </span>
                <ChevronRight
                  className="size-4 flex-none text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
              <CardChat
                id={r.ticket}
                threads={threads}
                onPress={onPress}
                className="mr-2"
              />
            </li>
          ))}
        </ul>
      </Card>
    )}
  </DoneShell>
);

/**
 * The Tickets page on a phone: the Open, Active and Done switch over one card of tickets, each
 * a single tap target that opens its pane. Sub-issues hang on a rail under their parent.
 */
export const PhoneTickets = ({
  m,
  details,
  filter,
  onFilter,
  onSelect,
  done,
  doneError,
  onOlder,
  onRetryDone,
  threads,
  onPress
}: Props) => {
  const show = phoneShowOf(filter.show);
  const openRows = useMemo(() => phoneTicketRows(m, details), [m, details]);
  const active = useMemo(() => activeRows(openRows), [openRows]);
  const rows = show === 'active' ? active : openRows;
  const counts: Record<PhoneShow, number | null> = {
    open: openRows.length,
    active: active.length,
    done: done?.issues ? done.issues.length : null
  };
  const pick = (next: PhoneShow) => onFilter({ ...filter, show: next });
  return (
    <>
      <ToggleGroup
        type="single"
        variant="segmented"
        className="w-full"
        aria-label="Show"
        value={show}
        onValueChange={(v) => {
          // Pressing the active item again reports an empty value: it keeps the show, but writes
          // the one the phone reads a stored show as (Open for Gaps), so Open always resets it
          const next = SHOWS.find((s) => s.show === v);
          if (next) pick(next.show);
          else if (filter.show !== show) pick(show);
        }}
      >
        {SHOWS.map(({ show: value, label }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            data-filter={value}
            className="h-10 flex-1"
          >
            {label}
            <span className="font-mono text-xs text-muted-foreground">
              {counts[value] ?? ''}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {show === 'done' ? (
        <DoneRows
          done={done}
          error={doneError}
          onSelect={onSelect}
          onOlder={onOlder}
          onRetry={onRetryDone}
          threads={threads}
          onPress={onPress}
        />
      ) : rows.length ? (
        <>
          {show === 'active' ? (
            <p className="text-xs text-muted-foreground">
              Active is what the agent works on or what waits on you. A parent
              stays as context for its active parts.
            </p>
          ) : null}
          <Card className="gap-0 overflow-hidden py-0 ring-border">
            <ul className="divide-y divide-border" data-rows="">
              {rows.map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  onSelect={onSelect}
                  threads={threads}
                  onPress={onPress}
                />
              ))}
            </ul>
          </Card>
        </>
      ) : show === 'open' ? (
        <Nothing
          title="No open tickets"
          icon={<ListTree />}
          className="flex-1 justify-center"
          action={
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-show-finished
                onClick={() => pick('done')}
              >
                Show finished
              </Button>
              <Button type="button" variant="ghost" size="sm" asChild>
                <a href={LINEAR_WORKSPACE} target="_blank" rel="noreferrer">
                  <ExternalLink />
                  Open Linear
                </a>
              </Button>
            </>
          }
        >
          Every COD ticket in this repo is done or canceled. A new one shows
          here on the next refresh.
        </Nothing>
      ) : (
        <Nothing
          title="No active tickets"
          icon={<ListTree />}
          className="flex-1 justify-center"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-show-open
              onClick={() => pick('open')}
            >
              Show open
            </Button>
          }
        >
          The agent works on nothing and nothing waits on you.
        </Nothing>
      )}
    </>
  );
};
