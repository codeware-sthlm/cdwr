import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import type { ReviewFinding } from '@codeware/shared/util/agent-review';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { type Model, prOf } from '../model';
import type { DeskState, TreeFilter } from '../state';
import type { QueueTreeNode } from '../types';
import { findingChip } from '../view/review';
import { whereText } from '../view/session';
import {
  filterTree,
  finished,
  finishedInFull,
  gapTone,
  placeText,
  stateName,
  stateTone,
  worstChild,
  worstTone
} from '../view/tree';
import { mergeBlocker } from '../view/waiting';

import { PrMark, StatusBadge } from './status-badge';

type Props = {
  m: Model;
  details: DeskState['details'];
  now: Date;
  filter: TreeFilter;
  onFilter: (filter: TreeFilter) => void;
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
};

const NO_FINDINGS: ReadonlyMap<string, readonly ReviewFinding[]> = new Map();

const TOGGLES: readonly (readonly [keyof TreeFilter, string])[] = [
  ['closed', 'Closed'],
  ['gaps', 'Gaps'],
  ['unqueued', 'Not queued']
];

/** A root's sub-issues are open unless the viewer chose otherwise; a finished root starts closed */
const expanded = (
  root: QueueTreeNode,
  open: Readonly<Record<string, boolean>>
): boolean => open[root.ticket] ?? !finishedInFull(root);

type NodeProps = Pick<
  Props,
  'm' | 'details' | 'now' | 'open' | 'onOpen' | 'selected' | 'onSelect'
> & { findings: NonNullable<Props['findings']> };

/** What a row says besides its title: gaps first, then everything else, one badge each */
const Badges = ({
  node,
  isOpen,
  m,
  details,
  findings
}: Pick<NodeProps, 'm' | 'details' | 'findings'> & {
  node: QueueTreeNode;
  isOpen: boolean;
}) => {
  const state = stateName(node.state);
  const place = placeText(node);
  const label = node.label?.replace(/^agent:/, '');
  const detail = details.get(node.ticket);
  const plan = detail && detail.steps > 0 ? detail : null;
  const s = m.session;
  const live =
    s?.ticket === node.ticket && (s.state === 'alive' || s.state === 'waiting');
  const where = live ? whereText(m).replace(/^\S+ on /, '') : '';
  // A watch entry counts for the ticket's PR, not for an older one
  const pr = prOf(details, node.ticket, node.pr);
  const entry = m.watch.get(node.ticket)?.entry;
  const watched =
    entry && (pr === null || String(entry.pr) === String(pr)) ? entry : null;
  const blocker = watched ? mergeBlocker(watched) : null;
  const worst = node.children.length && !isOpen ? worstChild(node) : null;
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
        <span className="text-muted-foreground font-mono text-xs">{place}</span>
      ) : null}
      {label === 'needs-input' ? (
        <StatusBadge tone="warn">needs-input</StatusBadge>
      ) : label ? (
        <Badge variant="outline">{label}</Badge>
      ) : null}
      {pr !== null ? <PrMark number={pr} tone="neutral" /> : null}
      {plan ? (
        <span className="text-muted-foreground font-mono text-xs">
          {`plan ${plan.done}/${plan.steps}`}
        </span>
      ) : null}
      {live ? (
        <StatusBadge tone={s?.state === 'waiting' ? 'warn' : 'info'}>
          {where ? `session · ${where}` : 'session'}
        </StatusBadge>
      ) : null}
      {watched ? (
        <StatusBadge tone={blocker === null ? 'ok' : 'review'}>
          {blocker ?? 'mergeable'}
        </StatusBadge>
      ) : null}
      {node.children.length && !isOpen ? (
        <span className="text-muted-foreground font-mono text-xs">
          {node.children.length}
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
  const { m, now, open, onOpen, selected, onSelect } = rest;
  const i = m.get(node.ticket);
  const title = node.title || i.title;
  const isOpen = expanded(node, open);
  const age = i.updatedAt
    ? shortAge((now.getTime() - Date.parse(i.updatedAt)) / 6e4)
    : null;
  return (
    <Collapsible
      asChild
      open={isOpen}
      onOpenChange={(o) => onOpen(node.ticket, o)}
    >
      <li>
        <div
          id={`tree-row-${node.ticket}`}
          tabIndex={-1}
          data-ticket={node.ticket}
          aria-current={selected === node.ticket ? 'true' : undefined}
          // Show in tree marks the row it focuses until it loses focus; a plain click draws no outline
          className={cn(
            'hover:bg-muted/50 data-shown:outline-ring flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 outline-none data-shown:outline-2 data-shown:outline-offset-2',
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
                aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${node.ticket} sub-issues`}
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
          <div
            data-badges=""
            className="flex w-80 flex-none flex-wrap items-center gap-1 max-md:w-full"
          >
            <Badges
              node={node}
              isOpen={isOpen}
              m={m}
              details={rest.details}
              findings={rest.findings}
            />
          </div>
          <span className="text-muted-foreground w-12 flex-none text-right font-mono text-xs max-lg:hidden">
            {age ?? ''}
          </span>
        </div>
        {node.truncated ? (
          <p className="text-muted-foreground pl-10 text-xs">
            more sub-issues than the query reads
          </p>
        ) : null}
        {node.children.length ? (
          <CollapsibleContent asChild>
            <ul className="border-border ml-4 grid gap-1.5 border-l pl-2">
              {node.children.map((c) => (
                <Node key={c.ticket} node={c} {...rest} />
              ))}
            </ul>
          </CollapsibleContent>
        ) : null}
      </li>
    </Collapsible>
  );
};

/** The filters: independent toggles drawn as one group */
const Filters = ({ filter, onFilter }: Pick<Props, 'filter' | 'onFilter'>) => (
  <ToggleGroup
    type="multiple"
    variant="outline"
    size="sm"
    spacing={0}
    aria-label="Filter"
    value={TOGGLES.filter(([key]) => filter[key]).map(([key]) => key)}
    onValueChange={(v) =>
      onFilter({
        closed: v.includes('closed'),
        gaps: v.includes('gaps'),
        unqueued: v.includes('unqueued')
      })
    }
  >
    {TOGGLES.map(([key, text]) => (
      <ToggleGroupItem key={key} value={key} data-filter={key}>
        {text}
      </ToggleGroupItem>
    ))}
  </ToggleGroup>
);

/** The Tree tab: the Review panel, the filters and each root with its sub-issues, a badge column that lines up */
export const QueueTree = ({
  m,
  details,
  now,
  filter,
  onFilter,
  open,
  onOpen,
  selected,
  onSelect,
  findings = NO_FINDINGS,
  review
}: Props) => {
  const roots = filterTree(m.tree, filter);
  return (
    <>
      {review ? <Card className="ring-border gap-0 px-4">{review}</Card> : null}
      <Filters filter={filter} onFilter={onFilter} />
      <Card className="ring-border gap-0 py-2">
        {roots.length ? (
          <ul className="grid gap-1.5">
            {roots.map((root) => (
              <Node
                key={root.ticket}
                node={root}
                m={m}
                details={details}
                now={now}
                open={open}
                onOpen={onOpen}
                selected={selected}
                onSelect={onSelect}
                findings={findings}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 py-6 text-sm">
            {m.tree.length
              ? 'No ticket matches the filter.'
              : 'No open ticket.'}
          </p>
        )}
      </Card>
      <p className="text-muted-foreground text-xs">
        Open tickets with their sub-issues, Done ones for 14 days, in the order
        the queue picks them: #n is the place, waiting an agent ticket the queue
        waits on, not queued one it would never pick. Red and amber badges are
        gaps from the audit (hover for the fix; amber is a candidate to check),
        blockers and review findings. Closed adds the finished roots with no
        gap, Gaps keeps the roots with a gap, Not queued those the queue would
        never pick.
      </p>
    </>
  );
};
