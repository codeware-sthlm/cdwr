import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { Label } from '@codeware/shared/ui/shadcn/components/label';
import { Switch } from '@codeware/shared/ui/shadcn/components/switch';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import type { ReviewFinding } from '@codeware/shared/util/agent-review';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import type { DataFailure } from '../../data';
import { DONE_WINDOW_DAYS } from '../../linear';
import type { ChatThreadRow } from '../../supabase';
import { type Model, prOf } from '../model';
import {
  type DeskState,
  type DoneList,
  TREE_SHOWS,
  type TreeFilter,
  type TreeShow
} from '../state';
import type { QueueTreeNode } from '../types';
import type { Press } from '../view/needs-buttons';
import { livePr } from '../view/pr';
import { findingChip } from '../view/review';
import { whereText } from '../view/session';
import {
  type DoneRow,
  type TreeContext,
  childProgress,
  closedBranch,
  doneRows,
  filterTree,
  finished,
  finishedInFull,
  gapTone,
  hiddenBranches,
  liveTicketOf,
  pathTo,
  placeText,
  showCounts,
  stateName,
  stateTone,
  treeContext,
  visibleChildren,
  worstChild,
  worstTone
} from '../view/tree';
import { mergeBlocker } from '../view/waiting';

import { CardChat } from './card-chat';
import { PrPill } from './links';
import { Loading, Nothing } from './states';
import { PrMark, StatusBadge } from './status-badge';

type Props = {
  m: Model;
  details: DeskState['details'];
  now: Date;
  filter: TreeFilter;
  onFilter: (filter: TreeFilter) => void;
  /** The parents whose finished sub-issues the viewer showed by hand */
  finishedOpen: Readonly<Record<string, boolean>>;
  onFinishedOpen: (ticket: string, show: boolean) => void;
  /** Opens or closes the sub-issues of every given ticket */
  onOpenAll: (tickets: readonly string[], open: boolean) => void;
  /** The roots the viewer opened or closed by hand */
  open: Readonly<Record<string, boolean>>;
  onOpen: (ticket: string, open: boolean) => void;
  /** The ticket whose pane is open, marked on its row */
  selected: string | null;
  /** A row opens the pane of its ticket */
  onSelect: (ticket: string) => void;
  /** The review's open findings by ticket, shown as AI badges on the rows */
  findings?: ReadonlyMap<string, readonly ReviewFinding[]>;
  /** The Review panel, above the filters */
  review?: ReactNode;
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

const NO_FINDINGS: ReadonlyMap<string, readonly ReviewFinding[]> = new Map();

/** What each show is called */
const SHOW_LABEL: Record<TreeShow, string> = {
  open: 'Open',
  gaps: 'Gaps',
  unqueued: 'Not queued',
  active: 'Active',
  done: 'Done'
};

/** The day a ticket finished, as the Done rows show it */
export const finishedDate = (at: string | null): string =>
  at === null
    ? ''
    : new Date(at).toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });

/** A ticket and every descendant of it that has sub-issues */
const parentsIn = (node: QueueTreeNode): string[] =>
  node.children.length
    ? [node.ticket, ...node.children.flatMap(parentsIn)]
    : [];

type NodeProps = Pick<
  Props,
  | 'm'
  | 'details'
  | 'now'
  | 'filter'
  | 'finishedOpen'
  | 'onFinishedOpen'
  | 'open'
  | 'onOpen'
  | 'selected'
  | 'onSelect'
  | 'threads'
  | 'onPress'
> & {
  findings: NonNullable<Props['findings']>;
  /** The tickets on the path to the live session's ticket, always open */
  forced: ReadonlySet<string>;
  /** The forced tickets and the live ticket itself, never folded */
  keep: ReadonlySet<string>;
};

/** What a row says besides its title: gaps first, then everything else, one badge each */
const Badges = ({
  node,
  isOpen,
  m,
  details,
  now,
  findings
}: Pick<NodeProps, 'm' | 'details' | 'now' | 'findings'> & {
  node: QueueTreeNode;
  isOpen: boolean;
}) => {
  const state = stateName(node.state);
  const place = placeText(node);
  const label = node.label?.replace(/^agent:/, '');
  const detail = details.get(node.ticket);
  const plan = detail && detail.steps > 0 ? detail : null;
  const s = m.session;
  const live = liveTicketOf(s) === node.ticket;
  const where = live ? whereText(m).replace(/^\S+ on /, '') : '';
  // A watch entry counts for the ticket's PR, not for an older one
  const pr = prOf(details, node.ticket, node.pr);
  const entry = m.watch.get(node.ticket)?.entry;
  const watched =
    entry && (pr === null || String(entry.pr) === String(pr)) ? entry : null;
  const blocker = watched ? mergeBlocker(watched) : null;
  const blockerTitle =
    blocker === null ? undefined : `merge blocker: ${blocker}`;
  // Without a github event the pill would read `queued`, which a merged ticket is not
  const reported =
    pr !== null &&
    livePr(m, details, { ticket: node.ticket, pr }).live !== undefined;
  const worst = node.children.length && !isOpen ? worstChild(node) : null;
  const progress = node.children.length ? childProgress(node) : null;
  return (
    <>
      {node.gaps.map((g) => (
        <span
          key={g.kind}
          data-gap={g.kind}
          title={
            m.gaps.find((a) => a.ticket === node.ticket && a.kind === g.kind)
              ?.fix
          }
        >
          <StatusBadge tone={gapTone(g.candidate)}>{g.kind}</StatusBadge>
        </span>
      ))}
      {node.blockers.map((b) => (
        <StatusBadge key={b} tone="warn">
          blocked by {b}
        </StatusBadge>
      ))}
      {(findings.get(node.ticket) ?? []).map((f) => {
        const chip = findingChip(f);
        return (
          <StatusBadge
            key={f.id}
            tone={f.severity === 'blocks' ? 'warn' : 'muted'}
          >
            {chip.text}
          </StatusBadge>
        );
      })}
      {state ? (
        <StatusBadge tone={stateTone(node.state)}>{state}</StatusBadge>
      ) : null}
      {place ? (
        <span className="font-mono text-xs text-muted-foreground">{place}</span>
      ) : null}
      {label === 'needs-input' ? (
        <StatusBadge tone="warn">needs-input</StatusBadge>
      ) : label ? (
        <Badge variant="outline">{label}</Badge>
      ) : null}
      {pr !== null ? (
        <span title={reported ? undefined : blockerTitle}>
          <PrMark number={pr} tone="neutral" />
        </span>
      ) : null}
      {reported ? (
        // The Queue Board's pill; the scheduler's first merge blocker is its tooltip
        <span data-pr-pill="" className="inline-flex items-center gap-1">
          <PrPill
            m={m}
            details={details}
            x={{ ticket: node.ticket, pr }}
            now={now}
            title={blockerTitle}
            ageClassName="font-mono text-xs text-muted-foreground"
          />
        </span>
      ) : null}
      {plan ? (
        <span className="font-mono text-xs text-muted-foreground">
          {`plan ${plan.done}/${plan.steps}`}
        </span>
      ) : null}
      {live ? (
        <StatusBadge tone={s?.state === 'waiting' ? 'warn' : 'info'}>
          {where ? `session · ${where}` : 'session'}
        </StatusBadge>
      ) : null}
      {watched && blocker === null ? (
        <StatusBadge tone="ok">mergeable</StatusBadge>
      ) : null}
      {/* No PR on the row to carry the tooltip: the blocker stays a badge */}
      {pr === null && blocker !== null ? (
        <StatusBadge tone="review">{blocker}</StatusBadge>
      ) : null}
      {progress ? (
        <span className="font-mono text-xs text-muted-foreground">
          {`${progress.done}/${progress.total}${progress.more ? '+' : ''} done`}
        </span>
      ) : null}
      {worst ? (
        <StatusBadge tone={worstTone(worst)}>{worst.text}</StatusBadge>
      ) : null}
    </>
  );
};

/** One ticket's row and, under it, its children */
const Node = ({ node, ...rest }: NodeProps & { node: QueueTreeNode }) => {
  const {
    m,
    now,
    filter,
    finishedOpen,
    onFinishedOpen,
    forced,
    keep,
    open,
    onOpen,
    selected,
    onSelect,
    threads,
    onPress
  } = rest;
  const i = m.get(node.ticket);
  const title = node.title || i.title;
  const pinned = forced.has(node.ticket);
  const isOpen = pinned || (open[node.ticket] ?? !finishedInFull(node));
  const own = finishedOpen[node.ticket] === true;
  const { shown, hidden } = visibleChildren(node, filter.finished || own, keep);
  const pinnedNote = `${node.ticket} sub-issues stay open: the live session is under it`;
  const foldable = node.children.some(closedBranch);
  const age = i.updatedAt
    ? shortAge((now.getTime() - Date.parse(i.updatedAt)) / 6e4)
    : null;
  return (
    <Collapsible
      asChild
      open={isOpen}
      onOpenChange={(o) => {
        if (!pinned) onOpen(node.ticket, o);
      }}
    >
      <li>
        <div
          id={`tree-row-${node.ticket}`}
          tabIndex={-1}
          data-ticket={node.ticket}
          aria-current={selected === node.ticket ? 'true' : undefined}
          className={cn(
            'flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 outline-none hover:bg-muted/50',
            selected === node.ticket && 'bg-muted',
            finished(node) && 'opacity-60'
          )}
          onClick={() => onSelect(node.ticket)}
        >
          {node.children.length ? (
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={pinned}
                title={pinned ? pinnedNote : undefined}
                aria-label={
                  pinned
                    ? pinnedNote
                    : `${isOpen ? 'Collapse' : 'Expand'} ${node.ticket} sub-issues`
                }
                onClick={(e) => e.stopPropagation()}
              >
                <ChevronRight
                  className={cn('transition-transform', isOpen && 'rotate-90')}
                />
              </Button>
            </CollapsibleTrigger>
          ) : (
            <span className="size-6 flex-none" aria-hidden="true" />
          )}
          <span className="w-20 flex-none font-mono text-xs font-semibold">
            {node.ticket}
          </span>
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left text-sm"
            data-title=""
          >
            {title}
          </button>
          <CardChat id={node.ticket} threads={threads} onPress={onPress} />
          <div
            data-badges=""
            className="flex flex-wrap items-center gap-1 @max-4xl:basis-full @max-4xl:pl-32 @4xl:w-80 @4xl:flex-none"
          >
            <Badges
              node={node}
              isOpen={isOpen}
              m={m}
              details={rest.details}
              now={now}
              findings={rest.findings}
            />
          </div>
          <span className="w-12 flex-none text-right font-mono text-xs text-muted-foreground @max-4xl:hidden">
            {age ?? ''}
          </span>
        </div>
        {node.truncated ? (
          <p className="pl-10 text-xs text-muted-foreground">
            more sub-issues than the query reads
          </p>
        ) : null}
        {node.children.length ? (
          <CollapsibleContent asChild>
            <ul className="ml-4 grid grid-cols-1 gap-1.5 border-l border-border pl-2 @max-2xl:ml-1 @max-2xl:pl-1.5">
              {shown.map((c) => (
                <Node key={c.ticket} node={c} {...rest} />
              ))}
              {hidden > 0 ? (
                <li className="pl-11">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-muted-foreground"
                    data-finished-more={node.ticket}
                    onClick={() => onFinishedOpen(node.ticket, true)}
                  >
                    {`⋯ ${hidden} finished sub-issue${hidden === 1 ? '' : 's'}`}
                  </Button>
                </li>
              ) : own && !filter.finished && foldable ? (
                <li className="pl-11">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-muted-foreground"
                    data-finished-less={node.ticket}
                    onClick={() => onFinishedOpen(node.ticket, false)}
                  >
                    Hide finished
                  </Button>
                </li>
              ) : null}
            </ul>
          </CollapsibleContent>
        ) : null}
      </li>
    </Collapsible>
  );
};

/** The filters: which roots to show, whether finished work comes back, and Expand all and Collapse all */
const Filters = ({
  m,
  ctx,
  filter,
  onFilter,
  onExpand,
  doneCount
}: Pick<Props, 'm' | 'filter' | 'onFilter'> & {
  ctx: TreeContext;
  onExpand: (open: boolean) => void;
  /** How many Done rows are loaded; null before the first read */
  doneCount: number | null;
}) => {
  const counts = showCounts(m.tree, filter.finished, ctx);
  const hidden = hiddenBranches(m.tree, filter.show, ctx);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div
        className="flex max-w-full min-w-0 items-center gap-2"
        title="Which roots to list. One at a time; each narrows the list."
      >
        <span className="text-xs text-muted-foreground">Show</span>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          // Five shows are wider than a phone: the group scrolls rather than the page
          className="min-w-0 overflow-x-auto"
          aria-label="Show"
          value={filter.show}
          onValueChange={(v) => {
            // Pressing the active item again reports an empty value: keep the show
            const show = TREE_SHOWS.find((s) => s === v);
            if (show) onFilter({ ...filter, show });
          }}
        >
          {TREE_SHOWS.map((show) => (
            <ToggleGroupItem key={show} value={show} data-filter={show}>
              {SHOW_LABEL[show]}
              <span className="font-mono text-xs text-muted-foreground">
                {show === 'done' ? (doneCount ?? '') : counts[show]}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {filter.show === 'done' ? null : (
        <>
          <div
            className="flex items-center gap-2"
            title="Adds the finished roots and branches back. Finished work with a gap or a blocker always shows."
          >
            <Switch
              id="tree-finished"
              aria-label="Show finished"
              data-filter="finished"
              checked={filter.finished}
              onCheckedChange={(finished) => onFilter({ ...filter, finished })}
            />
            <Label htmlFor="tree-finished">Show finished</Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {filter.finished ? `(${hidden} shown)` : `(${hidden} hidden)`}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              data-expand-all
              onClick={() => onExpand(true)}
            >
              Expand all
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              data-collapse-all
              onClick={() => onExpand(false)}
            >
              Collapse all
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

/** One line of what the badges and numbers on the rows mean */
const Legend = () => (
  <div
    aria-label="Legend"
    className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
  >
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono">#2</span> place in the queue
    </span>
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge tone="bad">gap</StatusBadge> from the audit, hover for the
      fix
    </span>
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge tone="warn">candidate</StatusBadge> gap to check
    </span>
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge tone="warn">blocked by</StatusBadge>
    </span>
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono">3/5 done</span> sub-issues
    </span>
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge tone="info">session</StatusBadge> live, path kept open
    </span>
  </div>
);

/**
 * What the Done show has in common on the tree and on the phone: the failed read with Retry, the
 * wait, the empty text and the button for the window before. The list itself is the caller's, drawn
 * from the rows, newest finished first.
 */
export const DoneShell = ({
  done,
  error,
  phone = false,
  onOlder,
  onRetry,
  children
}: Pick<Props, 'onOlder'> & {
  done: DoneList | null;
  error: DataFailure | undefined;
  /** Laid out for the phone: roomier controls, no padding of the card's own */
  phone?: boolean;
  onRetry: () => void;
  children: (rows: DoneRow[]) => ReactNode;
}) => {
  const rows = done?.issues ? doneRows(done.issues) : null;
  const days = (done?.windows ?? 1) * DONE_WINDOW_DAYS;
  const size = phone ? 'sm' : 'xs';
  return (
    <>
      {error ? (
        <div
          role="alert"
          className={cn(
            'flex flex-wrap items-center gap-3 text-sm text-destructive',
            !phone && 'px-4 py-3'
          )}
        >
          <span data-done-error="">{error.message}</span>
          <Button
            type="button"
            variant="outline"
            size={size}
            data-done-retry
            disabled={done?.loading === true}
            onClick={onRetry}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {rows === null ? (
        error ? null : phone ? (
          <Loading label="Loading finished tickets…" />
        ) : (
          <p role="status" className="px-4 py-6 text-sm text-muted-foreground">
            Loading finished tickets…
          </p>
        )
      ) : rows.length ? (
        children(rows)
      ) : phone ? (
        <Nothing title={`No ticket finished in the last ${days} days`} />
      ) : (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {`No ticket finished in the last ${days} days`}
        </p>
      )}
      {done ? (
        <div className={phone ? 'self-start' : 'px-2 pt-2'}>
          <Button
            type="button"
            variant="ghost"
            size={size}
            className="text-muted-foreground"
            data-show-older
            // Not disabled while it reads: the button keeps the focus that pressed it
            aria-disabled={done.loading}
            onClick={() => {
              if (!done.loading) onOlder();
            }}
          >
            {`Show older than ${days} days`}
          </Button>
        </div>
      ) : null}
    </>
  );
};

/** The Done show: a flat list of finished tickets, newest first, and a button for the window before */
const DoneView = ({
  done,
  error,
  selected,
  onSelect,
  onOlder,
  onRetry,
  threads,
  onPress
}: Pick<Props, 'selected' | 'onSelect' | 'onOlder' | 'threads' | 'onPress'> & {
  done: DoneList | null;
  error: DataFailure | undefined;
  onRetry: () => void;
}) => (
  <DoneShell done={done} error={error} onOlder={onOlder} onRetry={onRetry}>
    {(rows) => (
      <ul className="grid grid-cols-1 gap-1.5">
        {rows.map((r) => (
          <li key={r.ticket}>
            <div
              id={`tree-row-${r.ticket}`}
              tabIndex={0}
              data-ticket={r.ticket}
              aria-current={selected === r.ticket ? 'true' : undefined}
              className={cn(
                'flex cursor-pointer items-center gap-x-3 rounded-md px-2 py-1.5 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring',
                selected === r.ticket && 'bg-muted'
              )}
              onClick={() => onSelect(r.ticket)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(r.ticket);
                }
              }}
            >
              <span className="w-20 flex-none font-mono text-xs font-semibold">
                {r.ticket}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
              <span
                data-finished=""
                className="flex-none text-right font-mono text-xs text-muted-foreground"
              >
                {finishedDate(r.completedAt)}
              </span>
              <CardChat id={r.ticket} threads={threads} onPress={onPress} />
            </div>
          </li>
        ))}
      </ul>
    )}
  </DoneShell>
);

/** The Tickets page's tree: the Review panel, the filters and each root with its sub-issues, a badge column that lines up */
export const QueueTree = ({
  m,
  details,
  now,
  filter,
  onFilter,
  finishedOpen,
  onFinishedOpen,
  onOpenAll,
  open,
  onOpen,
  selected,
  onSelect,
  findings = NO_FINDINGS,
  review,
  done,
  doneError,
  onOlder,
  onRetryDone,
  threads,
  onPress
}: Props) => {
  const ctx = treeContext(m);
  const roots = filterTree(m.tree, filter, ctx);
  const live = ctx.liveTicket;
  const forced = new Set(live ? pathTo(m.tree, live) : []);
  const keep = new Set(live ? [...forced, live] : []);
  const showDone = filter.show === 'done';
  return (
    <>
      {review ? <Card className="gap-0 px-4 ring-border">{review}</Card> : null}
      <Filters
        m={m}
        ctx={ctx}
        filter={filter}
        onFilter={onFilter}
        doneCount={done?.issues ? done.issues.length : null}
        onExpand={(o) =>
          onOpenAll(
            roots.flatMap(parentsIn).filter((t) => !forced.has(t)),
            o
          )
        }
      />
      <Card className="gap-0 py-2 ring-border">
        {showDone ? (
          <DoneView
            done={done}
            error={doneError}
            selected={selected}
            onSelect={onSelect}
            onOlder={onOlder}
            onRetry={onRetryDone}
            threads={threads}
            onPress={onPress}
          />
        ) : roots.length ? (
          <ul className="grid grid-cols-1 gap-1.5">
            {roots.map((root) => (
              <Node
                key={root.ticket}
                node={root}
                m={m}
                details={details}
                now={now}
                filter={filter}
                finishedOpen={finishedOpen}
                onFinishedOpen={onFinishedOpen}
                forced={forced}
                keep={keep}
                open={open}
                onOpen={onOpen}
                selected={selected}
                onSelect={onSelect}
                findings={findings}
                threads={threads}
                onPress={onPress}
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            {m.tree.length
              ? 'No ticket matches the filter.'
              : 'No open ticket.'}
          </p>
        )}
      </Card>
      {showDone ? null : <Legend />}
    </>
  );
};
