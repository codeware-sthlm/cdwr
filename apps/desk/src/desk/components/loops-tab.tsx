import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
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
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight, Inbox } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';

import { NONE } from '../format';
import type { Model } from '../model';
import { type DeskState, QUEUE_TAB_TITLE, type SitesTab } from '../state';
import {
  LOOP_GROUPS,
  LOOP_KIND_TEXT,
  type Loop,
  type LoopFilter,
  NO_LOOP_FILTER,
  liveLoopFilter,
  loopKinds,
  loopRows
} from '../view/loops';
import {
  type MenuItem,
  type Press,
  type RowButton,
  loopButtonsOf,
  loopRowOf,
  loopSecondaryOf,
  rowButtons
} from '../view/needs-buttons';
import { type NeedsRow, needsRowsOf } from '../view/overview';
import { NEEDS_KIND_TEXT } from '../view/queue';
import type { WaitRow } from '../view/waiting';

import { CopyCommand, type OnCopy, TicketIds } from './copy-command';
import { type DeskColumn, cells, heads } from './desk-table';
import { ageOf } from './open-loops';
import { PressButton, RowMenu } from './row-actions';
import { Loading, Nothing } from './states';

const ANY = 'any';

const GROUP_TEXT: Record<Loop['group'], string> = {
  broken: 'Broken',
  waiting: 'Waiting on you',
  watching: 'Watching'
};

type LoopCell = {
  loop: Loop;
  button: RowButton | null;
  /** The quiet second button: Dismiss beside a refused command's Resend */
  secondary: RowButton | null;
  /** Whether the button is drawn filled: merge, approve or rerun */
  emphasis: boolean;
  /** The row's other actions behind its ⋯, from the Needs you row it came from */
  menu: readonly MenuItem[];
  /** What a menu item was refused, or a snooze refusal */
  note: string;
  /** A gap's fix command and the tickets it covers, when it has them */
  gap: NeedsRow['gap'];
};

const Filters = ({
  filter,
  loops,
  onFilter
}: {
  filter: LoopFilter;
  loops: readonly Loop[];
  onFilter: (filter: LoopFilter) => void;
}) => (
  <div className="flex flex-wrap items-center gap-2">
    <Select
      value={filter.group}
      onValueChange={(v) => {
        const group = LOOP_GROUPS.find((g) => g === v);
        onFilter({ ...filter, group: group ?? ANY });
      }}
    >
      <SelectTrigger aria-label="Group">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>Group: any</SelectItem>
        {LOOP_GROUPS.map((g) => (
          <SelectItem key={g} value={g}>
            {GROUP_TEXT[g]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <Select
      value={filter.kind}
      onValueChange={(v) => {
        const kind = loopKinds(loops).find((k) => k === v);
        onFilter({ ...filter, kind: kind ?? ANY });
      }}
    >
      <SelectTrigger aria-label="Kind">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>Kind: any</SelectItem>
        {loopKinds(loops).map((k) => (
          <SelectItem key={k} value={k}>
            {LOOP_KIND_TEXT[k]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

/** The snoozed rows in a fold under the loops, each with its Wake button and the note a refusal left; nothing without a snoozed row */
const SnoozedFold = ({
  m,
  state,
  rows,
  onPress
}: {
  m: Model;
  state: DeskState;
  rows: readonly NeedsRow[];
  onPress: (press: Press) => void;
}) => {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button
          id="snoozed"
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
        >
          <ChevronRight
            className={cn('transition-transform', open && 'rotate-90')}
          />
          Snoozed · {rows.length}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Card className="gap-0 py-0 ring-border" aria-label="Snoozed">
          <ul>
            {rows.map((r) => {
              const note = state.controls.snoozeNotes.get(r.ticket);
              return (
                <li
                  key={r.ticket + r.kind}
                  className="flex items-center gap-3 border-t px-4 py-2.5 first:border-t-0"
                  data-kind={r.kind}
                  data-snoozed={r.ticket}
                >
                  <Badge variant="muted" className="shrink-0">
                    {NEEDS_KIND_TEXT[r.kind]}
                  </Badge>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm">
                      <span className="font-mono font-semibold">
                        {r.ticket}
                      </span>
                      {r.title ? ` · ${r.title}` : ''}
                    </span>
                    {note ? (
                      <span
                        className="truncate text-xs text-muted-foreground"
                        role="status"
                      >
                        {note}
                      </span>
                    ) : null}
                  </div>
                  {m.controls === null ? null : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-sm"
                      aria-label={`Wake ${r.ticket}`}
                      disabled={state.controls.snoozing.has(r.ticket)}
                      data-press="wake"
                      onClick={() =>
                        onPress({ kind: 'wake', ticket: r.ticket })
                      }
                    >
                      Wake
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      </CollapsibleContent>
    </Collapsible>
  );
};

/** The Loops tab: every open loop with why, since when and the buttons that move it, filtered by group and kind, and the snoozed rows apart */
export const LoopsTab = ({
  m,
  state,
  now,
  loops,
  waits,
  onSelect,
  onPress,
  onCopy,
  onSites
}: {
  m: Model;
  state: DeskState;
  now: Date;
  loops: readonly Loop[];
  waits: readonly WaitRow[];
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
  onCopy: OnCopy;
  /** Opens a tab of Sites, where a ticketless deploy or refused platform command is shown best */
  onSites: (tab: SitesTab) => void;
}) => {
  const [chosen, setFilter] = useState<LoopFilter>(NO_LOOP_FILTER);
  // The queue view has not loaded until the scheduler has published it
  if (!m.runs)
    return (
      <Card className="gap-0 py-0 ring-border">
        <Loading />
      </Card>
    );
  const filter = liveLoopFilter(loops, chosen);
  const needs = needsRowsOf(waits);
  const t = now.getTime();
  const buttonOf = loopButtonsOf(m, state, needs, t);
  const secondaryOf = loopSecondaryOf(m, state);
  const shown = loopRows(loops, filter).map((loop): LoopCell => {
    const row = loopRowOf(needs, loop);
    const buttons = row ? rowButtons(m, state, row, t) : null;
    const { menu, note } = buttons ?? { menu: [], note: '' };
    const gap =
      loop.kind === 'gap'
        ? (needs.find((n) => n.gap && `gap:${n.ticket}` === loop.id)?.gap ??
          null)
        : null;
    // A hand-off's Done or Drop first, else the Needs you row's own primary, Label included
    const button = buttonOf(loop) ?? buttons?.primary ?? null;
    // Filled for the action that settles the row, as on Needs you; a hand-off's Done or Drop stays outlined
    const emphasis =
      (buttons?.emphasis ?? false) &&
      button !== null &&
      button.press.kind !== 'done' &&
      button.press.kind !== 'drop';
    const secondary = secondaryOf(loop);
    return {
      loop,
      button,
      secondary,
      emphasis,
      menu,
      note: [note, button?.note ?? '', secondary?.note ?? '']
        .filter(Boolean)
        .join(' · '),
      gap
    };
  });
  const snoozed = needs.filter((r) => r.snoozed && r.settled === null);
  // A ticketless loop opens where it is shown best: a deploy on Deploys, a refused platform command on Sites
  const openOf = (loop: Loop): (() => void) | null => {
    const { ticket } = loop;
    if (ticket !== null) return () => onSelect(ticket);
    if (loop.kind === 'deploy-failed') return () => onSites('deploys');
    if (loop.kind === 'command-refused') return () => onSites('sites');
    return null;
  };
  const columns: DeskColumn<LoopCell>[] = [
    {
      key: 'ticket',
      label: 'Ticket',
      cellClassName: 'font-mono font-semibold',
      cell: ({ loop }) => loop.ticket ?? NONE
    },
    {
      key: 'kind',
      label: 'Kind',
      hideBelow: 'sm',
      cell: ({ loop }) => (
        <Badge variant="muted">{LOOP_KIND_TEXT[loop.kind]}</Badge>
      )
    },
    {
      key: 'why',
      label: 'Why',
      cellClassName: 'w-full max-w-0 min-w-32',
      cell: ({ loop, note, gap }) => (
        <div className="grid min-w-0 gap-1">
          <div className="truncate">{loop.why}</div>
          {gap?.command || (gap && loop.ticket === null) ? (
            // The command and the ids are the row's own controls: a click on them does not open it
            <div
              className="flex flex-col items-start gap-1 py-0.5"
              onClick={(e) => e.stopPropagation()}
            >
              {gap.command ? (
                <CopyCommand command={gap.command} onCopy={onCopy} />
              ) : null}
              {loop.ticket === null ? (
                <TicketIds tickets={gap.tickets} onTicket={onSelect} />
              ) : null}
            </div>
          ) : null}
          {note ? (
            <div
              className="truncate text-xs text-muted-foreground"
              role="status"
            >
              {note}
            </div>
          ) : null}
        </div>
      )
    },
    {
      key: 'since',
      label: 'Since',
      cellClassName: 'font-mono text-xs text-muted-foreground',
      cell: ({ loop }) => ageOf(loop.since, now) || NONE
    },
    {
      key: 'action',
      label: <span className="sr-only">Action</span>,
      headClassName: 'text-right',
      // As narrow as its buttons, never narrower
      cellClassName: 'w-px',
      // The buttons do not open the row
      cellProps: ({ button, menu }) =>
        button || menu.length ? { onClick: (e) => e.stopPropagation() } : {},
      cell: ({ loop, button, secondary, emphasis, menu }) =>
        button || menu.length ? (
          <div className="flex items-center justify-end gap-1">
            {button ? (
              <PressButton
                button={button}
                primary={emphasis}
                onPress={onPress}
              />
            ) : null}
            {secondary ? (
              <PressButton
                button={secondary}
                primary={false}
                onPress={onPress}
              />
            ) : null}
            {loop.ticket !== null ? (
              <RowMenu ticket={loop.ticket} menu={menu} onPress={onPress} />
            ) : null}
          </div>
        ) : null
    }
  ];
  const seen = new Set<string>();
  return (
    <>
      <Filters filter={filter} loops={loops} onFilter={setFilter} />
      <Card className="gap-0 py-0 ring-border">
        {shown.length ? (
          <Table label={QUEUE_TAB_TITLE.loops}>
            <TableHeader>
              <TableRow>{heads(columns)}</TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => {
                const { loop } = row;
                const ticket = loop.ticket;
                const open = openOf(loop);
                // The first row of a ticket carries the id that focus returns to
                const first = ticket !== null && !seen.has(ticket);
                if (ticket !== null) seen.add(ticket);
                const selected =
                  ticket !== null && state.ui.queueTicket === ticket;
                const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
                  // A key on a button inside the row is the button's
                  if (
                    open &&
                    e.target === e.currentTarget &&
                    (e.key === 'Enter' || e.key === ' ')
                  ) {
                    e.preventDefault();
                    open();
                  }
                };
                return (
                  <TableRow
                    key={loop.id}
                    id={first ? `queue-row-${ticket}` : undefined}
                    tabIndex={open ? 0 : undefined}
                    className={cn(open && 'cursor-pointer')}
                    data-loop={loop.id}
                    data-group={loop.group}
                    data-ticket={ticket ?? undefined}
                    data-state={selected ? 'selected' : undefined}
                    aria-current={selected ? 'true' : undefined}
                    onClick={open ?? undefined}
                    onKeyDown={key}
                  >
                    {cells(columns, row)}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : loops.length ? (
          <Nothing
            title="No loop matches the filter"
            icon={<Inbox />}
            action={
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => setFilter(NO_LOOP_FILTER)}
              >
                Clear the filter
              </Button>
            }
          />
        ) : (
          <Nothing title="No open loop" icon={<Inbox />} />
        )}
      </Card>
      <SnoozedFold m={m} state={state} rows={snoozed} onPress={onPress} />
    </>
  );
};
