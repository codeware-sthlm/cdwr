import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader
} from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { Label } from '@codeware/shared/ui/shadcn/components/label';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from '@codeware/shared/ui/shadcn/components/popover';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@codeware/shared/ui/shadcn/components/select';
import { Switch } from '@codeware/shared/ui/shadcn/components/switch';
import {
  Table,
  TableBody,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { ChevronRight, CircleHelp, MessageCircle } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';

import { dayTime, plural } from '../format';
import { REFINE_PROJECTS, type RefineFilter, isRefineProject } from '../state';
import type { Press } from '../view/needs-buttons';
import type { PaneView } from '../view/pane';
import type { StatusTone } from '../view/queue';
import {
  BAND_TONE,
  CAP_TOTAL,
  CHANGE_TONE,
  PART_KEYS,
  PART_LABEL,
  PART_TONE,
  PROJECT_LABEL,
  type PartBar,
  type PartKey,
  type ProposalState,
  type ProposalView,
  REFINEMENT_HELP,
  type RefineRow,
  type RefineView,
  VALIDITY_TONE,
  acceptLine,
  changeText,
  rowSummary,
  scoreBand,
  validityLine
} from '../view/refinement';

import { type DeskColumn, cells, heads } from './desk-table';
import { DetailPane, PaneList, PaneRow } from './detail-pane';
import { HIDE_BELOW } from './hide-below';
import { IdLink } from './links';
import { Loading, Nothing } from './states';
import { PrMark, StatusBadge, textTone, toneDot } from './status-badge';

// The Refinement page: the open tickets ranked by their weekly score, and the pane of one with its
// parts, its evidence and the newest run's proposals on it. Accepting a proposal sends the desk's
// command; the NUC applies it in Linear, or drafts a rewrite or split on the ticket for his yes
// there. Nothing here writes Linear.

const STATE_TONE: Record<ProposalState, StatusTone> = {
  open: 'info',
  // Accepted but applied nothing: it waits for Accept again
  accepted: 'warn',
  pending: 'info',
  drafting: 'info',
  drafted: 'info',
  applied: 'ok',
  refused: 'warn',
  dismissed: 'muted'
};

const STATE_LABEL: Record<ProposalState, string> = {
  open: 'open',
  accepted: 'not applied',
  pending: 'pending',
  drafting: 'drafting',
  drafted: 'draft posted',
  applied: 'applied',
  refused: 'refused',
  dismissed: 'dismissed'
};

const meter = cva('', {
  variants: {
    tone: {
      ok: 'indicator:bg-ok',
      warn: 'indicator:bg-warn',
      bad: 'indicator:bg-bad',
      info: 'indicator:bg-info',
      review: 'indicator:bg-review',
      muted: 'indicator:bg-muted-foreground'
    } satisfies Record<StatusTone, string>
  }
});

const Swatch = ({ part }: { part: PartKey }) => (
  <span className={toneDot({ tone: PART_TONE[part] })} aria-hidden="true" />
);

/** One bar of a part, in the part's colour and filled by its share of the cap */
const PartMeter = ({
  part,
  className
}: {
  part: PartBar;
  className?: string;
}) => (
  <Progress
    value={part.share}
    aria-label={`${part.label} ${part.points} of ${part.cap}`}
    className={cn('h-1.5', meter({ tone: PART_TONE[part.key] }), className)}
  />
);

/** The score tinted by its band; an obsolete ticket's is struck through */
const Score = ({ r, className }: { r: RefineRow; className?: string }) => {
  const band = scoreBand(r.score, r.validity.value);
  return (
    <span
      data-band={band}
      className={cn(
        'font-semibold tabular-nums',
        textTone({ tone: BAND_TONE[band] }),
        band === 'obsolete' && 'line-through',
        className
      )}
    >
      {r.score}
    </span>
  );
};

/** The validity a run judged; a ticket none has read has none to show */
const ValidityPill = ({ r }: { r: RefineRow }) =>
  r.judged ? (
    <StatusBadge tone={VALIDITY_TONE[r.validity.value]}>
      {r.validity.value}
    </StatusBadge>
  ) : (
    <StatusBadge tone="muted">not read</StatusBadge>
  );

/** Which colour is which part, for the bars */
const Legend = ({ className }: { className?: string }) => (
  <span
    className={cn(
      'flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground',
      className
    )}
    aria-label="Part colours"
    data-legend
  >
    {PART_KEYS.map((key) => (
      <span key={key} className="flex items-center gap-1.5">
        <Swatch part={key} />
        {PART_LABEL[key]}
      </span>
    ))}
  </span>
);

const Help = () => (
  <Popover>
    <PopoverTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="ml-auto"
        aria-label="How refinement works"
        data-help
      >
        <CircleHelp />
      </Button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      className="w-80 gap-3 p-4 sm:w-96"
      data-help-content
    >
      {REFINEMENT_HELP.map((section) => (
        <PopoverHeader key={section.title} className="gap-1 text-xs">
          <PopoverTitle className="font-semibold">{section.title}</PopoverTitle>
          {section.paragraphs.map((text) => (
            <PopoverDescription key={text}>{text}</PopoverDescription>
          ))}
        </PopoverHeader>
      ))}
    </PopoverContent>
  </Popover>
);

const Line = ({ children }: { children: ReactNode }) => (
  <li className="text-xs wrap-anywhere text-muted-foreground">{children}</li>
);

const Note = ({ text }: { text: string | undefined }) =>
  text ? (
    <small className="text-xs text-warn-text" role="status">
      {text}
    </small>
  ) : null;

// ---------- The table ----------

/** The columns give way when the list is narrow, by the list's own width: a phone, or a pane open beside it. Ticket, title, score and change always stay */
export const refineColumns: DeskColumn<RefineRow>[] = [
  {
    key: 'rank',
    label: '#',
    hideBelow: 'xl',
    cellClassName: 'rank text-xs text-muted-foreground tabular-nums',
    cell: (r) => r.rank
  },
  {
    key: 'ticket',
    label: 'Ticket',
    cell: (r) => <IdLink id={r.ticket} inline />
  },
  {
    key: 'status',
    label: 'Status',
    hideBelow: 'xl',
    cell: (r) =>
      r.status ? (
        <StatusBadge tone={r.status.tone}>{r.status.name}</StatusBadge>
      ) : null
  },
  {
    key: 'title',
    label: 'Title',
    // Never narrower than a few words, held by the cell since max-w-0 drops a child's minimum
    cellClassName: 'title w-full max-w-0 min-w-40',
    cell: (r) => (
      <div
        className={cn(
          'truncate',
          r.validity.value === 'obsolete' && 'text-muted-foreground'
        )}
      >
        {r.title}
      </div>
    )
  },
  {
    key: 'score',
    label: 'Score',
    cellClassName: 'score',
    cell: (r) => <Score r={r} />
  },
  {
    key: 'change',
    label: 'Change',
    cellClassName: (r) =>
      cn('change tabular-nums', textTone({ tone: CHANGE_TONE[r.change.kind] })),
    cellProps: (r) => ({ 'data-change': r.change.kind }),
    cell: (r) => changeText(r.change)
  },
  {
    key: 'validity',
    label: 'Validity',
    hideBelow: '2xl',
    cell: (r) => <ValidityPill r={r} />
  },
  {
    key: 'parts',
    label: 'Parts',
    hideBelow: '3xl',
    cell: (r) => (
      <span className="flex items-center gap-1" data-parts>
        {r.parts.map((p) => (
          <PartMeter key={p.key} part={p} className="w-6" />
        ))}
      </span>
    )
  },
  {
    key: 'proposals',
    label: 'Proposals',
    hideBelow: '2xl',
    cellProps: (r) => ({ 'data-proposals': r.ticket }),
    cell: (r) => {
      const summary = rowSummary(r);
      if (summary === null) return null;
      return summary.kind === 'open' ? (
        <StatusBadge tone="info">{summary.count} open</StatusBadge>
      ) : summary.kind === 'dismiss' ? (
        <StatusBadge tone="info">{summary.count} to dismiss</StatusBadge>
      ) : (
        <StatusBadge tone={STATE_TONE[summary.state]}>
          {STATE_LABEL[summary.state]}
        </StatusBadge>
      );
    }
  }
];

const RankRow = ({
  r,
  selected,
  onSelect
}: {
  r: RefineRow;
  selected: boolean;
  onSelect: (ticket: string) => void;
}) => {
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.ticket);
    }
  };
  return (
    <TableRow
      id={`refine-row-${r.ticket}`}
      tabIndex={0}
      className="cursor-pointer"
      data-ticket={r.ticket}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        // A link in the row goes where it points
        if (e.target instanceof Element && e.target.closest('a')) return;
        onSelect(r.ticket);
      }}
      onKeyDown={key}
    >
      {cells(refineColumns, r)}
    </TableRow>
  );
};

type RankProps = {
  rows: readonly RefineRow[];
  selected: string | null;
  onSelect: (ticket: string) => void;
};

/** The ranked rows as a table of their own card */
const RankTable = ({
  rows,
  label,
  selected,
  onSelect
}: RankProps & { label: string }) => (
  <Card className="gap-0 py-0 ring-border">
    <Table label={label}>
      <TableHeader>
        <TableRow>{heads(refineColumns)}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <RankRow
            key={r.ticket}
            r={r}
            selected={selected === r.ticket}
            onSelect={onSelect}
          />
        ))}
      </TableBody>
    </Table>
  </Card>
);

/** The tickets Linear closed since the run, folded away unless the selected ticket is one of them: their scores stay readable, their proposals cannot be accepted */
const ClosedGroup = ({ rows, selected, onSelect }: RankProps) => {
  const holdsSelected = rows.some((r) => r.ticket === selected);
  const [open, setOpen] = useState(holdsSelected);
  useEffect(() => {
    if (holdsSelected) setOpen(true);
  }, [holdsSelected]);
  if (!rows.length) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-closed-group>
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
        >
          <ChevronRight
            className={cn('transition-transform', open && 'rotate-90')}
          />
          Closed since the run ({rows.length})
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <RankTable
          rows={rows}
          label="Tickets closed since the run"
          selected={selected}
          onSelect={onSelect}
        />
      </CollapsibleContent>
    </Collapsible>
  );
};

const Filters = ({
  view,
  filter,
  onFilter
}: {
  view: RefineView;
  filter: RefineFilter;
  onFilter: (filter: RefineFilter) => void;
}) => (
  <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
    <div className="flex items-center gap-2">
      <Switch
        id="refine-proposals-only"
        aria-label="Proposals only"
        data-filter="proposals"
        checked={filter.proposalsOnly}
        onCheckedChange={(proposalsOnly) =>
          onFilter({ ...filter, proposalsOnly })
        }
      />
      <Label htmlFor="refine-proposals-only">Proposals only</Label>
    </div>
    <Select
      value={filter.project}
      onValueChange={(project) => {
        if (isRefineProject(project)) onFilter({ ...filter, project });
      }}
    >
      <SelectTrigger aria-label="Filter by project" data-filter="project">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REFINE_PROJECTS.map((p) => (
          <SelectItem key={p} value={p}>
            {PROJECT_LABEL[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <span data-count>
      {plural(view.rows.length, 'ticket', 'tickets')}
      {view.rows.length === view.all.length ? '' : ` of ${view.all.length}`}
    </span>
    <Legend className={cn('ml-auto', HIDE_BELOW['3xl'])} />
  </div>
);

const Header = ({ view, now }: { view: RefineView; now: Date }) =>
  view.run === null ? (
    <p className="text-xs text-muted-foreground">No run yet</p>
  ) : (
    <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
      <span data-run="at">
        Last run {dayTime(Date.parse(view.run.at), now.getTime())}
      </span>
      <span data-run="read">
        {plural(view.run.read, 'ticket', 'tickets')} read
      </span>
      <span data-run="proposals">
        {view.run.open
          ? `${view.run.open} of ${plural(view.run.proposals, 'proposal', 'proposals')} open`
          : view.run.closedOpen
            ? `none to accept · ${view.run.closedOpen} on closed tickets`
            : view.run.proposals
              ? `${plural(view.run.proposals, 'proposal', 'proposals')}, all answered`
              : 'No proposals'}
      </span>
    </p>
  );

type PageProps = {
  /** Null before the data loads */
  view: RefineView | null;
  now: Date;
  filter: RefineFilter;
  onFilter: (filter: RefineFilter) => void;
  selected: string | null;
  onSelect: (ticket: string) => void;
  /** The pane of the selected ticket; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

/** The Refinement page: the ranked table and the pane of the selected ticket beside it */
export const RefinementPage = ({
  view,
  now,
  filter,
  onFilter,
  selected,
  onSelect,
  pane
}: PageProps) => {
  if (view === null)
    return (
      <Card className="gap-0 py-0 ring-border">
        <Loading />
      </Card>
    );
  if (!view.all.length && !view.closed.length)
    return (
      <Card className="gap-0 py-0 ring-border">
        <Nothing title="No refinement yet">
          The weekly sweep ranks the open tickets once it has run.
        </Nothing>
      </Card>
    );
  const open = selected !== null && pane !== null;
  return (
    <PaneRow>
      <PaneList className={cn('gap-3', open && 'max-xl:hidden')}>
        <div className="flex items-center gap-2">
          <Header view={view} now={now} />
          <Help />
        </div>
        <Filters view={view} filter={filter} onFilter={onFilter} />
        {view.rows.length ? (
          <RankTable
            rows={view.rows}
            label="Open tickets by score"
            selected={selected}
            onSelect={onSelect}
          />
        ) : (
          <Card className="gap-0 py-0 ring-border">
            {view.all.length ? (
              <Nothing title="No ticket matches">
                Turn a filter off to see the rest.
              </Nothing>
            ) : (
              <Nothing title="No open ticket in the index">
                Every ticket in it was closed since the run.
              </Nothing>
            )}
          </Card>
        )}
        <ClosedGroup
          rows={view.closed}
          selected={selected}
          onSelect={onSelect}
        />
      </PaneList>
      {open ? pane : null}
    </PaneRow>
  );
};

// ---------- The pane ----------

/** What the pane's buttons do; each starts a request the page then shows */
export type RefinementActions = {
  accept: (proposal: string, ticket: string, action: string) => void;
  dismiss: (proposal: string) => void;
};

type PaneProps = {
  row: RefineRow;
  /** The ticket pane's primary button and its notes, for the ticket's queue row */
  buttons: ReactNode;
  /** The ticket pane's ⋯ menu */
  menu: ReactNode;
  /** The ticket's PR, as the ticket pane marks it */
  pr: PaneView['pr'];
  /** The Ask press: a new chat about the ticket, or the open thread */
  ask: Press;
  onPress: (press: Press) => void;
  /** The desk can send: it has a control token and a host to send to */
  can: boolean;
  actions: RefinementActions;
  /** Proposal ids whose Accept is in flight */
  accepting: ReadonlySet<string>;
  /** Proposal ids whose Dismiss is in flight */
  dismissing: ReadonlySet<string>;
  /** Proposal id -> why its last Accept failed or was refused */
  acceptNotes: ReadonlyMap<string, string>;
  /** Proposal id -> why its last Dismiss failed or was refused */
  dismissNotes: ReadonlyMap<string, string>;
  onClose: () => void;
};

const PartCard = ({ part }: { part: PartBar }) => (
  <div className="flex flex-col gap-1" data-part={part.key}>
    <div className="flex items-center gap-2 text-sm">
      <Swatch part={part.key} />
      <span className="font-medium">{part.label}</span>
      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
        {part.points} / {part.cap}
      </span>
    </div>
    <PartMeter part={part} />
    {part.evidence.length ? (
      <ul className="flex flex-col gap-0.5">
        {part.evidence.map((line, i) => (
          <Line key={`${i} ${line}`}>{line}</Line>
        ))}
      </ul>
    ) : null}
  </div>
);

const ProposalCard = ({
  p,
  status,
  can,
  actions,
  accepting,
  dismissing,
  acceptNotes,
  dismissNotes
}: {
  p: ProposalView;
  /** The ticket's status name, for the note on a closed ticket */
  status: string | undefined;
} & Pick<
  PaneProps,
  | 'can'
  | 'actions'
  | 'accepting'
  | 'dismissing'
  | 'acceptNotes'
  | 'dismissNotes'
>) => {
  const busy = accepting.has(p.id) || dismissing.has(p.id);
  return (
    <Card
      className="gap-2 py-3 ring-border"
      data-proposal={p.id}
      data-state={p.state}
    >
      <CardHeader className="flex flex-wrap items-center gap-2 px-4">
        <h3 className="text-xs font-semibold text-muted-foreground">
          {p.kind}
        </h3>
        <StatusBadge tone="muted">{p.action}</StatusBadge>
        {p.target ? <IdLink id={p.target} inline /> : null}
        <span className="ml-auto">
          <StatusBadge tone={STATE_TONE[p.state]}>
            {STATE_LABEL[p.state]}
          </StatusBadge>
        </span>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-4 text-sm">
        <span className="wrap-anywhere">{p.summary}</span>
        <ul className="flex flex-col gap-0.5">
          {p.evidence.map((line, i) => (
            <Line key={`${i} ${line}`}>{line}</Line>
          ))}
        </ul>
        <Note text={p.note ? `refused: ${p.note}` : undefined} />
        <Note text={acceptNotes.get(p.id)} />
        <Note text={dismissNotes.get(p.id)} />
        {p.ticketClosed && p.dismissable ? (
          <p className="text-xs text-muted-foreground" data-ticket-closed>
            The ticket is closed{status ? ` (${status})` : ''}, so there is
            nothing to accept.
          </p>
        ) : null}
        {p.acceptable ? (
          <p className="text-xs" data-accept-line>
            <span className="text-muted-foreground">Accept: </span>
            {acceptLine(p)}
          </p>
        ) : null}
        {p.dismissable ? (
          <span className="flex flex-wrap items-center gap-2">
            {p.acceptable ? (
              <Button
                type="button"
                size="sm"
                data-cmd="refine-accept"
                aria-label={`Accept the ${p.kind} proposal`}
                disabled={!can || busy}
                onClick={() => actions.accept(p.id, p.ticket, p.action)}
              >
                Accept
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-cmd="refine-dismiss"
              aria-label={`Dismiss the ${p.kind} proposal`}
              disabled={!can || busy}
              onClick={() => actions.dismiss(p.id)}
            >
              Dismiss
            </Button>
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
};

/** The pane of a ticket: its score, each part with its evidence, and the newest run's proposals on it */
export const RefinementPane = ({
  row,
  buttons,
  menu,
  pr,
  ask,
  onPress,
  onClose,
  ...rest
}: PaneProps) => (
  <DetailPane
    label={`Refinement of ${row.ticket}`}
    header={
      <>
        <IdLink id={row.ticket} inline />
        {row.status ? (
          <StatusBadge tone={row.status.tone}>{row.status.name}</StatusBadge>
        ) : null}
        {pr ? (
          <Badge variant="muted">
            <PrMark number={pr.number} tone={pr.tone} />
          </Badge>
        ) : null}
        {row.rank === null ? null : (
          <StatusBadge tone="muted">#{row.rank}</StatusBadge>
        )}
        <ValidityPill r={row} />
        <Score r={row} className="ml-1 text-sm" />
      </>
    }
    title={row.title}
    menu={menu}
    actions={
      <>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ask"
          aria-label={`Ask about ${row.ticket}`}
          onClick={() => onPress(ask)}
        >
          <MessageCircle />
          Ask
        </Button>
        {buttons}
      </>
    }
    onClose={onClose}
  >
    <Card className="gap-2 py-3 ring-border" data-section="score">
      <CardHeader className="flex items-center gap-2 px-4">
        <h3 className="text-xs font-semibold text-muted-foreground">Score</h3>
        {row.judged ? null : (
          <StatusBadge tone="warn">not read in depth</StatusBadge>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4">
        <div className="flex items-baseline gap-2">
          <Score r={row} className="text-2xl" />
          <span className="text-xs text-muted-foreground tabular-nums">
            / {CAP_TOTAL} ·{' '}
            <span className={textTone({ tone: CHANGE_TONE[row.change.kind] })}>
              {changeText(row.change)}
            </span>{' '}
            since the last run
          </span>
        </div>
        {row.parts.map((part) => (
          <PartCard key={part.key} part={part} />
        ))}
        <div className="flex flex-col gap-1" data-part="validity">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="font-medium">Validity</span>
            {/* An unjudged ticket's validity is only the score's default, never a judgement */}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {row.judged ? validityLine(row.validity) : 'not read'}
            </span>
          </div>
          {row.validity.evidence.length ? (
            <ul className="flex flex-col gap-0.5">
              {row.validity.evidence.map((line, i) => (
                <Line key={`${i} ${line}`}>{line}</Line>
              ))}
            </ul>
          ) : null}
        </div>
      </CardContent>
    </Card>
    {row.proposals.length ? (
      row.proposals.map((p) => (
        <ProposalCard key={p.id} p={p} status={row.status?.name} {...rest} />
      ))
    ) : (
      <Card className="gap-0 py-0 ring-border" data-section="proposals">
        <Nothing title="No proposals">
          The newest run found no drift on this ticket.
        </Nothing>
      </Card>
    )}
  </DetailPane>
);
