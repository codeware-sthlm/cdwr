import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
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
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import {
  Tabs,
  TabsList,
  TabsTrigger
} from '@codeware/shared/ui/shadcn/components/tabs';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { Inbox } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';

import type { Model } from '../model';
import {
  type DeskState,
  QUEUE_TABS,
  QUEUE_TAB_TITLE,
  type QueueTab,
  bucketsLoaded
} from '../state';
import { type Press, rowButtons } from '../view/needs-buttons';
import { needsRowsOf } from '../view/overview';
import {
  NO_ROW_FILTER,
  type QueueRow,
  type RowFilter,
  filterRows,
  hostOptions,
  queueCounts,
  queueRows,
  statusOptions
} from '../view/queue';
import type { WaitRow } from '../view/waiting';

import { PANE_LIST, PANE_ROW } from './detail-pane';
import { SnoozedFold } from './needs-you';
import { PressButton, RowMenu } from './row-actions';
import { PrMark, StatusBadge } from './status-badge';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  onTab: (tab: QueueTab) => void;
  /** Opens the pane of a ticket; the pane's own close sends null */
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
  /** Opens or closes the fold of snoozed rows under the Needs you tab */
  onSnoozedOpen: (open: boolean) => void;
  /** The wait rows, worked out once a render */
  waits: readonly WaitRow[];
  /** What the Tree tab draws */
  tree: ReactNode;
  /** The pane of the selected ticket; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

/** The Select value for no filter; Radix has no empty item value */
const ANY = 'any';

const EMPTY_TEXT: Record<Exclude<QueueTab, 'tree'>, string> = {
  needs: 'Nothing waits on you',
  next: 'Nothing to take',
  flight: 'No open pull request',
  handoffs: 'No hand-off left',
  all: 'No open ticket',
  ideas: 'No suggestion'
};

/** The tabs whose rows come from the queue view, which has not loaded until the scheduler has published it */
const needsView = (tab: QueueTab): boolean =>
  tab === 'needs' || tab === 'next' || tab === 'flight' || tab === 'handoffs';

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

const Row = ({
  r,
  m,
  state,
  now,
  selected,
  first,
  onSelect,
  onPress
}: {
  r: QueueRow;
  m: Model;
  state: DeskState;
  now: Date;
  selected: boolean;
  /** The first row of its ticket in the table, which carries the id that focus returns to */
  first: boolean;
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
}) => {
  const buttons = r.needs ? rowButtons(m, state, r.needs, now.getTime()) : null;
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
      className="cursor-pointer"
      data-ticket={r.ticket}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(r.ticket)}
      onKeyDown={key}
    >
      <TableCell className="font-mono font-semibold">{r.ticket}</TableCell>
      <TableCell className="w-full max-w-0">
        <div className="truncate">{r.title}</div>
        {r.needs?.sub ? (
          <div className="text-muted-foreground truncate text-xs">
            {r.needs.sub}
          </div>
        ) : null}
        {buttons?.note ? (
          <div className="text-muted-foreground truncate text-xs" role="status">
            {buttons.note}
          </div>
        ) : null}
      </TableCell>
      <TableCell>
        <StatusBadge tone={r.status.tone}>{r.status.label}</StatusBadge>
      </TableCell>
      <TableCell>
        {r.pr ? (
          <PrMark number={r.pr.number} tone={r.pr.tone} />
        ) : (
          <span className="text-muted-foreground">–</span>
        )}
      </TableCell>
      <TableCell className="text-muted-foreground text-xs max-lg:hidden">
        {r.host ?? '–'}
      </TableCell>
      <TableCell className="text-muted-foreground font-mono text-xs">
        {r.ageMs === null ? '–' : shortAge(r.ageMs / 6e4)}
      </TableCell>
      {buttons && r.needs ? (
        // The row's own buttons do not select it
        <TableCell onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-end gap-2">
            <PressButton
              button={buttons.primary}
              primary={buttons.emphasis}
              onPress={onPress}
            />
            <RowMenu ticket={r.ticket} menu={buttons.menu} onPress={onPress} />
          </div>
        </TableCell>
      ) : null}
    </TableRow>
  );
};

const Nothing = ({
  title,
  children
}: {
  title: string;
  children?: ReactNode;
}) => (
  <Empty className="py-10">
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <Inbox />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {children ? <EmptyDescription>{children}</EmptyDescription> : null}
    </EmptyHeader>
  </Empty>
);

/** The rows of a tab with their filters; remounted per tab so a filter does not carry over */
const TabTable = ({
  tab,
  m,
  state,
  now,
  waits,
  onSelect,
  onPress,
  onSnoozedOpen
}: Pick<
  Props,
  'm' | 'state' | 'now' | 'waits' | 'onSelect' | 'onPress' | 'onSnoozedOpen'
> & {
  tab: Exclude<QueueTab, 'tree'>;
}) => {
  const [filter, setFilter] = useState<RowFilter>(NO_ROW_FILTER);
  const rows = queueRows(tab, m, state.details, now, waits);
  const shown = filterRows(rows, filter);
  const loading = needsView(tab)
    ? !m.runs
    : tab === 'ideas'
      ? state.data.ideas === null
      : !bucketsLoaded(state.data);
  const actions = tab === 'needs';
  return (
    <>
      <Filters filter={filter} rows={rows} onFilter={setFilter} />
      <Card className="ring-border gap-0 py-0">
        {loading ? (
          <p className="text-muted-foreground px-4 py-6 text-sm">Loading…</p>
        ) : shown.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ticket</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>PR</TableHead>
                <TableHead className="max-lg:hidden">Host</TableHead>
                <TableHead>Age</TableHead>
                {actions ? (
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r, n) => (
                <Row
                  key={r.ticket + (r.kind ?? '')}
                  r={r}
                  m={m}
                  state={state}
                  now={now}
                  selected={state.ui.queueTicket === r.ticket}
                  first={shown.findIndex((x) => x.ticket === r.ticket) === n}
                  onSelect={onSelect}
                  onPress={onPress}
                />
              ))}
            </TableBody>
          </Table>
        ) : rows.length ? (
          <Nothing title="No ticket matches the filter">
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => setFilter(NO_ROW_FILTER)}
            >
              Clear the filter
            </Button>
          </Nothing>
        ) : (
          <Nothing title={EMPTY_TEXT[tab]} />
        )}
      </Card>
      {actions && m.runs ? (
        <SnoozedFold
          m={m}
          state={state}
          rows={needsRowsOf(waits).filter((r) => r.snoozed)}
          open={state.ui.snoozedOpen}
          onOpen={onSnoozedOpen}
          onPress={onPress}
        />
      ) : null}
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
  onPress,
  onSnoozedOpen,
  waits,
  tree,
  pane
}: Props) => {
  const tab = state.ui.queueTab;
  const counts = queueCounts(m, waits);
  const selected = state.ui.queueTicket !== null && pane !== null;
  return (
    <div className={PANE_ROW}>
      <div
        className={cn(
          PANE_LIST,
          'gap-3',
          // A pane takes the whole page on a screen too narrow to hold both
          selected && 'max-xl:hidden'
        )}
      >
        <Tabs
          value={tab}
          onValueChange={(v) => {
            const next = QUEUE_TABS.find((t) => t === v);
            if (next) onTab(next);
          }}
        >
          <div className="max-w-full overflow-x-auto">
            <TabsList>
              {QUEUE_TABS.map((t) => (
                <TabsTrigger key={t} value={t} data-tab={t} className="px-3">
                  {QUEUE_TAB_TITLE[t]}
                  {counts[t] ? (
                    <span className="text-muted-foreground font-mono text-xs">
                      {counts[t]}
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
        {tab === 'tree' ? (
          tree
        ) : (
          <TabTable
            key={tab}
            tab={tab}
            m={m}
            state={state}
            now={now}
            waits={waits}
            onSelect={onSelect}
            onPress={onPress}
            onSnoozedOpen={onSnoozedOpen}
          />
        )}
      </div>
      {selected ? pane : null}
    </div>
  );
};
