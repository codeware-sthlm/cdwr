import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@codeware/shared/ui/shadcn/components/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { Tabs, TabsTrigger } from '@codeware/shared/ui/shadcn/components/tabs';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { Inbox } from 'lucide-react';
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState
} from 'react';

import { NONE } from '../format';
import type { Model } from '../model';
import {
  type DeskState,
  QUEUE_TABS,
  QUEUE_TAB_TITLE,
  type QueueTab,
  type SitesTab,
  bucketsLoaded
} from '../state';
import type { Loop } from '../view/loops';
import type { Press } from '../view/needs-buttons';
import {
  NO_ROW_FILTER,
  type QueueRow,
  type RowFilter,
  TABLE_GROUP_TEXT,
  type TicketTab,
  filterRows,
  hostOptions,
  queueCounts,
  queueRows,
  statusOptions
} from '../view/queue';
import type { WaitRow } from '../view/waiting';

import { CopyCommand, type OnCopy, TicketIds } from './copy-command';
import { type DeskColumn, cells, heads } from './desk-table';
import { PaneList, PaneRow } from './detail-pane';
import { LoopsTab } from './loops-tab';
import {
  NotReadyPane,
  type NotReadyTabProps,
  NotReadyTable,
  cardsLeft
} from './not-ready-tab';
import { QueueBoard } from './queue-board';
import { Loading, Nothing } from './states';
import { PrMark, StatusBadge } from './status-badge';
import { TabPanel, TabStrip } from './tab-panel';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  onTab: (tab: QueueTab) => void;
  /** Opens the pane of a ticket; the pane's own close sends null */
  onSelect: (ticket: string) => void;
  /** Opens Open PRs with the pane of a ticket */
  onPrs: (ticket: string) => void;
  onPress: (press: Press) => void;
  /** Copies a gap's fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
  /** Opens a tab of Sites, from a ticketless loop */
  onSites: (tab: SitesTab) => void;
  /** The wait rows, worked out once a render */
  waits: readonly WaitRow[];
  /** Every open loop, worked out once a render */
  loops: readonly Loop[];
  /** The pane of the selected ticket; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
  /** The Not ready tab's deck and its moves */
  notReady: NotReadyTabProps;
  /** Closes the pane */
  onClose: () => void;
};

/** The Select value for no filter; Radix has no empty item value */
const ANY = 'any';

const EMPTY_TEXT: Record<TicketTab, string> = {
  table: 'Nothing on the table',
  prs: 'No open PR',
  all: 'No open ticket'
};

/** The tabs whose rows come from the queue view, which has not loaded until the scheduler has published it */
const needsView = (tab: TicketTab): boolean => tab === 'table' || tab === 'prs';

const Filters = ({
  filter,
  rows,
  onFilter
}: {
  filter: RowFilter;
  rows: readonly QueueRow[];
  onFilter: (filter: RowFilter) => void;
}) => (
  <div className="flex flex-wrap items-center gap-2">
    <Input
      type="search"
      value={filter.text}
      placeholder="Filter by title or id"
      aria-label="Filter by title or id"
      className="w-full md:w-64"
      onChange={(e) => onFilter({ ...filter, text: e.target.value })}
    />
    <Select
      value={filter.status ?? ANY}
      onValueChange={(v) =>
        onFilter({ ...filter, status: v === ANY ? null : v })
      }
    >
      <SelectTrigger aria-label="Status">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>Status: all</SelectItem>
        {statusOptions(rows).map((s) => (
          <SelectItem key={s} value={s}>
            {s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <Select
      value={filter.host ?? ANY}
      onValueChange={(v) => onFilter({ ...filter, host: v === ANY ? null : v })}
    >
      <SelectTrigger aria-label="Host">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>Host: any</SelectItem>
        {hostOptions(rows).map((h) => (
          <SelectItem key={h} value={h}>
            {h}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

type QueueCellRow = { r: QueueRow };

type QueueColumn = DeskColumn<QueueCellRow> & {
  /** The tab flag that shows the column; none shows it always */
  when?: 'table';
};

/**
 * The columns of the queue table, the tab's own among them. The ones that give way when the
 * list is narrow hide by the list's own width: a phone, or a pane open beside it. Status goes
 * last, on a phone, so the title keeps its room beside the buttons; Ticket, Title and the
 * buttons always stay
 */
export const queueColumns = ({
  m,
  table,
  onSelect,
  onPrs,
  onCopy
}: {
  m: Model;
  /** The tab is On the table's: it shows what a row waits on, and links its PR to Open PRs when that tab lists it */
  table: boolean;
  onSelect: (ticket: string) => void;
  onPrs: (ticket: string) => void;
  onCopy: OnCopy;
}): DeskColumn<QueueCellRow>[] => {
  const all: QueueColumn[] = [
    {
      key: 'ticket',
      label: 'Ticket',
      cellClassName: 'font-mono font-semibold',
      cell: ({ r }) => r.ticket
    },
    {
      key: 'title',
      label: 'Title',
      // The minimum sits on the cell: max-w-0 drops a child's minimum and the title spills into Status
      cellClassName: 'w-full max-w-0 min-w-32',
      cell: ({ r }) => {
        const settled = r.needs?.settled ?? null;
        return (
          <>
            <div className="truncate">{r.title}</div>
            {r.parents ? (
              <div className="truncate text-xs text-muted-foreground">
                under{' '}
                {r.parents.map((p, i) => (
                  <span key={p}>
                    {i > 0 ? ' › ' : null}
                    <button
                      type="button"
                      className="font-mono hover:underline"
                      aria-label={`Open ${p}, a parent of ${r.ticket}`}
                      onClick={(e) => {
                        // The link opens the parent, not the row
                        e.stopPropagation();
                        onSelect(p);
                      }}
                    >
                      {p}
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {settled !== null || r.needs?.sub ? (
              <div className="truncate text-xs text-muted-foreground">
                {settled ?? r.needs?.sub}
              </div>
            ) : null}
            {r.needs?.gap?.command || r.needs?.kind === 'cleanup' ? (
              // The command and the ids are the row's own controls: a click on them does not select it
              <div
                className="flex flex-col items-start gap-1 py-0.5"
                onClick={(e) => e.stopPropagation()}
              >
                {r.needs.gap?.command ? (
                  <CopyCommand command={r.needs.gap.command} onCopy={onCopy} />
                ) : null}
                {r.needs.kind === 'cleanup' && r.needs.gap ? (
                  <TicketIds
                    tickets={r.needs.gap.tickets}
                    onTicket={onSelect}
                  />
                ) : null}
              </div>
            ) : null}
          </>
        );
      }
    },
    {
      key: 'status',
      label: 'Status',
      hideBelow: 'sm',
      cell: ({ r }) => (
        <StatusBadge tone={r.status.tone}>{r.status.label}</StatusBadge>
      )
    },
    {
      key: 'waits',
      label: 'Waits on',
      when: 'table',
      hideBelow: '3xl',
      cellClassName: 'text-xs text-muted-foreground',
      cell: ({ r }) => r.waits ?? NONE
    },
    {
      key: 'pr',
      label: 'PR',
      hideBelow: 'xl',
      cell: ({ r }) =>
        r.pr && table && m.slots.some((x) => x.ticket === r.ticket) ? (
          <button
            type="button"
            className="hover:underline"
            aria-label={`Open PR ${r.pr.number} of ${r.ticket}`}
            onClick={(e) => {
              // The link does not select the row
              e.stopPropagation();
              onPrs(r.ticket);
            }}
          >
            <PrMark number={r.pr.number} tone={r.pr.tone} />
          </button>
        ) : r.pr ? (
          <PrMark number={r.pr.number} tone={r.pr.tone} />
        ) : (
          <span className="text-muted-foreground">{NONE}</span>
        )
    },
    {
      key: 'host',
      label: 'Host',
      hideBelow: '4xl',
      cellClassName: 'text-xs text-muted-foreground',
      cell: ({ r }) => r.host ?? NONE
    },
    {
      key: 'age',
      label: 'Age',
      hideBelow: '3xl',
      cellClassName: 'font-mono text-xs text-muted-foreground',
      cell: ({ r }) => (r.ageMs === null ? NONE : shortAge(r.ageMs / 6e4))
    }
  ];
  return all.filter((c) => c.when === undefined || table);
};

const Row = ({
  r,
  selected,
  first,
  columns,
  onSelect
}: {
  r: QueueRow;
  selected: boolean;
  /** The first row of its ticket in the table, which carries the id that focus returns to */
  first: boolean;
  columns: readonly DeskColumn<QueueCellRow>[];
  onSelect: (ticket: string) => void;
}) => {
  const settled = r.needs?.settled ?? null;
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    // A key on a button inside the row is the button's
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.ticket);
    }
  };
  return (
    <TableRow
      id={first ? `queue-row-${r.ticket}` : undefined}
      tabIndex={0}
      className={cn(
        'cursor-pointer',
        settled !== null && 'text-muted-foreground'
      )}
      data-ticket={r.ticket}
      data-settled={settled !== null ? '' : undefined}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(r.ticket)}
      onKeyDown={key}
    >
      {cells(columns, { r })}
    </TableRow>
  );
};

/** The rows of a tab with their filters; remounted per tab so a filter does not carry over */
const TabTable = ({
  tab,
  m,
  state,
  now,
  waits,
  onSelect,
  onPrs,
  onCopy
}: Pick<
  Props,
  'm' | 'state' | 'now' | 'waits' | 'onSelect' | 'onPrs' | 'onCopy'
> & {
  tab: TicketTab;
}) => {
  const [filter, setFilter] = useState<RowFilter>(NO_ROW_FILTER);
  const rows = queueRows(tab, m, state.details, now, waits);
  const shown = filterRows(rows, filter);
  const loading = needsView(tab) ? !m.runs : !bucketsLoaded(state.data);
  const table = tab === 'table';
  const columns = queueColumns({ m, table, onSelect, onPrs, onCopy });
  return (
    <>
      <Filters filter={filter} rows={rows} onFilter={setFilter} />
      <Card className="gap-0 py-0 ring-border">
        {loading ? (
          <Loading />
        ) : shown.length ? (
          <Table label={QUEUE_TAB_TITLE[tab]}>
            <TableHeader>
              <TableRow>{heads(columns)}</TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r, n) => (
                <Fragment key={r.ticket + (r.kind ?? '')}>
                  {table && r.group && shown[n - 1]?.group !== r.group ? (
                    <TableRow
                      data-group={r.group}
                      className="bg-muted/40 hover:bg-muted/40"
                    >
                      <TableCell
                        colSpan={columns.length}
                        className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                      >
                        {TABLE_GROUP_TEXT[r.group]}
                      </TableCell>
                    </TableRow>
                  ) : null}
                  <Row
                    r={r}
                    selected={state.ui.queueTicket === r.ticket}
                    first={shown.findIndex((x) => x.ticket === r.ticket) === n}
                    columns={columns}
                    onSelect={onSelect}
                  />
                </Fragment>
              ))}
            </TableBody>
          </Table>
        ) : rows.length ? (
          <Nothing
            title="No ticket matches the filter"
            icon={<Inbox />}
            action={
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => setFilter(NO_ROW_FILTER)}
              >
                Clear the filter
              </Button>
            }
          />
        ) : (
          <Nothing title={EMPTY_TEXT[tab]} icon={<Inbox />} />
        )}
      </Card>
    </>
  );
};

/** The Queue page: a tab per view of the queue, each a filterable table of tickets, and the pane of the selected one beside it */
export const QueuePage = ({
  m,
  state,
  now,
  onTab,
  onSelect,
  onPrs,
  onPress,
  onCopy,
  onSites,
  waits,
  loops,
  pane,
  notReady,
  onClose
}: Props) => {
  const tab = state.ui.queueTab;
  // The deck's cards moved this visit, which the scheduler has yet to take off the deck
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  const cards = cardsLeft(notReady.deck, moved);
  const counts = {
    ...queueCounts(m, waits),
    loops: m.runs ? loops.length : null,
    'not-ready': m.runs ? cards.length : null
  };
  const ticket = state.ui.queueTicket;
  // A ticket on the deck opens the card and its moves; any other, the ticket's own pane
  const card =
    tab === 'not-ready'
      ? (cards.find((c) => c.ticket === ticket) ?? null)
      : null;
  // Read and written at once, so two moves that resolve out of order both stay moved
  const movedNow = useRef(moved);
  movedNow.current = moved;
  const onMoved = (done: string) => {
    const after = new Set(movedNow.current).add(done);
    movedNow.current = after;
    setMoved(after);
    const all = notReady.deck.cards;
    const at = all.findIndex((c) => c.ticket === done);
    const open = (c: (typeof all)[number]) => !after.has(c.ticket);
    const next =
      all.slice(at + 1).find(open) ??
      all.slice(0, Math.max(0, at)).reverse().find(open) ??
      null;
    if (next) onSelect(next.ticket);
    else onClose();
  };
  const shownPane = card ? (
    <NotReadyPane
      card={card}
      now={now}
      props={notReady}
      onPress={onPress}
      onMoved={onMoved}
      onClose={onClose}
    />
  ) : (
    pane
  );
  const selected = ticket !== null && shownPane !== null;
  return (
    <PaneRow>
      <PaneList
        className={cn(
          // A pane takes the whole page on a screen too narrow to hold both
          selected && 'max-xl:hidden'
        )}
      >
        <Tabs
          className="gap-3"
          value={tab}
          onValueChange={(v) => {
            const next = QUEUE_TABS.find((t) => t === v);
            if (next) onTab(next);
          }}
        >
          <TabStrip tab={tab}>
            {QUEUE_TABS.map((t) => (
              <TabsTrigger key={t} value={t} data-tab={t} className="px-3">
                {QUEUE_TAB_TITLE[t]}
                {t === 'prs' && m.runs ? (
                  // Against the limit as the scheduler counts it, parked PRs included, like the PR meter
                  <span className="font-mono text-xs text-muted-foreground">
                    {`${m.limit.used}/${m.limit.max}`}
                  </span>
                ) : counts[t] ? (
                  <span className="font-mono text-xs text-muted-foreground">
                    {counts[t]}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabStrip>
          <TabPanel tab={tab} className="flex min-w-0 flex-col gap-3">
            {tab === 'board' ? (
              <QueueBoard
                m={m}
                state={state}
                now={now}
                onSelect={onSelect}
                threads={state.data.chatThreads ?? []}
                onPress={onPress}
              />
            ) : tab === 'not-ready' ? (
              <NotReadyTable
                cards={cards}
                later={notReady.deck.later}
                loaded={m.runs !== null && notReady.deckLoaded}
                now={now}
                selected={ticket}
                can={notReady.can}
                sending={notReady.sending}
                onSelect={onSelect}
                onClear={(t) => {
                  // A ticket brought back from Later may come back to the deck this visit
                  const after = new Set(movedNow.current);
                  after.delete(t);
                  movedNow.current = after;
                  setMoved(after);
                  void notReady.actions.clearLater(t);
                }}
              />
            ) : tab === 'loops' ? (
              <LoopsTab
                m={m}
                state={state}
                now={now}
                loops={loops}
                waits={waits}
                onSelect={onSelect}
                onPress={onPress}
                onCopy={onCopy}
                onSites={onSites}
              />
            ) : (
              <TabTable
                key={tab}
                tab={tab}
                m={m}
                state={state}
                now={now}
                waits={waits}
                onSelect={onSelect}
                onPrs={onPrs}
                onCopy={onCopy}
              />
            )}
          </TabPanel>
        </Tabs>
      </PaneList>
      {selected ? shownPane : null}
    </PaneRow>
  );
};
