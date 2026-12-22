import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader
} from '@codeware/shared/ui/shadcn/components/card';
import { Label } from '@codeware/shared/ui/shadcn/components/label';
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
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent, ReactNode } from 'react';

import { dayTime, plural } from '../format';
import { REFINE_PROJECTS, type RefineFilter, isRefineProject } from '../state';
import type { StatusTone } from '../view/queue';
import {
  PROJECT_LABEL,
  type PartBar,
  type ProposalState,
  type ProposalView,
  type RefineRow,
  type RefineView,
  changeText,
  validityLine
} from '../view/refinement';

import { DetailPane, PaneList, PaneRow } from './detail-pane';
import { IdLink } from './links';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

// The Refinement page: the open tickets ranked by their weekly score, and the pane of one with its
// parts, its evidence and the newest run's proposals on it. Accepting a proposal sends the desk's
// command; the NUC applies it in Linear, or drafts a rewrite or split on the ticket for his yes
// there. Nothing here writes Linear.

/** The columns that give way when the list is narrow, by the list's own width: a phone, or a pane open beside it. Ticket, title, score and change always stay */
const HIDE = {
  rank: '@max-xl:hidden',
  parts: '@max-3xl:hidden',
  proposals: '@max-2xl:hidden'
} as const;

const STATE_TONE: Record<ProposalState, StatusTone> = {
  open: 'info',
  accepted: 'ok',
  pending: 'info',
  drafting: 'info',
  drafted: 'info',
  applied: 'ok',
  refused: 'warn',
  dismissed: 'muted'
};

const STATE_LABEL: Record<ProposalState, string> = {
  open: 'open',
  accepted: 'accepted',
  pending: 'pending',
  drafting: 'drafting',
  drafted: 'draft posted',
  applied: 'applied',
  refused: 'refused',
  dismissed: 'dismissed'
};

/** One bar of a part, filled by its share of the cap */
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
    className={cn('h-1.5', className)}
  />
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
      <TableCell
        className={cn(
          'rank text-xs text-muted-foreground tabular-nums',
          HIDE.rank
        )}
      >
        {r.rank}
      </TableCell>
      <TableCell>
        <IdLink id={r.ticket} inline />
      </TableCell>
      {/* Never narrower than a few words, held by the cell since max-w-0 drops a child's minimum */}
      <TableCell className="title w-full max-w-0 min-w-40">
        <div className="truncate">{r.title}</div>
      </TableCell>
      <TableCell className="score font-semibold tabular-nums">
        {r.score}
      </TableCell>
      <TableCell
        className="change text-muted-foreground tabular-nums"
        data-change={r.change.kind}
      >
        {changeText(r.change)}
      </TableCell>
      <TableCell className={HIDE.parts}>
        <span className="flex items-center gap-1" data-parts>
          {r.parts.map((p) => (
            <PartMeter key={p.key} part={p} className="w-6" />
          ))}
        </span>
      </TableCell>
      <TableCell className={HIDE.proposals}>
        {r.open ? (
          <StatusBadge tone="info">{r.open} open</StatusBadge>
        ) : (
          <span className="text-muted-foreground">
            {r.proposals.length ? 'answered' : ''}
          </span>
        )}
      </TableCell>
    </TableRow>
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
        {plural(view.run.proposals, 'proposal', 'proposals')}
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
  if (!view.all.length)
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
        <Header view={view} now={now} />
        <Filters view={view} filter={filter} onFilter={onFilter} />
        <Card className="gap-0 py-0 ring-border">
          {view.rows.length ? (
            <Table label="Open tickets by score">
              <TableHeader>
                <TableRow>
                  <TableHead className={HIDE.rank}>#</TableHead>
                  <TableHead>Ticket</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead className={HIDE.parts}>Parts</TableHead>
                  <TableHead className={HIDE.proposals}>Proposals</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.rows.map((r) => (
                  <RankRow
                    key={r.ticket}
                    r={r}
                    selected={selected === r.ticket}
                    onSelect={onSelect}
                  />
                ))}
              </TableBody>
            </Table>
          ) : (
            <Nothing title="No ticket matches">
              Turn a filter off to see the rest.
            </Nothing>
          )}
        </Card>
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
    <div className="flex items-baseline gap-2 text-sm">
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
  can,
  actions,
  accepting,
  dismissing,
  acceptNotes,
  dismissNotes
}: { p: ProposalView } & Omit<PaneProps, 'row' | 'onClose'>) => {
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
        {p.state === 'open' || p.state === 'refused' ? (
          <span className="flex flex-wrap items-center gap-2">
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
            {p.action === 'rewrite' || p.action === 'split' ? (
              <small
                className="text-xs text-muted-foreground"
                data-hint="draft"
              >
                Accept drafts the change on the ticket; your yes there applies
                it.
              </small>
            ) : null}
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
};

/** The pane of a ticket: its score, each part with its evidence, and the newest run's proposals on it */
export const RefinementPane = ({ row, onClose, ...rest }: PaneProps) => (
  <DetailPane
    label={`Refinement of ${row.ticket}`}
    header={
      <>
        <IdLink id={row.ticket} inline />
        <StatusBadge tone="muted">#{row.rank}</StatusBadge>
      </>
    }
    title={row.title}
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
          <span className="text-2xl font-semibold tabular-nums">
            {row.score}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            / 100 · {changeText(row.change)} since the last run
          </span>
        </div>
        {row.parts.map((part) => (
          <PartCard key={part.key} part={part} />
        ))}
        <div className="flex flex-col gap-1" data-part="validity">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="font-medium">Validity</span>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {validityLine(row.validity)}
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
      row.proposals.map((p) => <ProposalCard key={p.id} p={p} {...rest} />)
    ) : (
      <Card className="gap-0 py-0 ring-border" data-section="proposals">
        <Nothing title="No proposals">
          The newest run found no drift on this ticket.
        </Nothing>
      </Card>
    )}
  </DetailPane>
);
