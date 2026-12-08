import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import type { Model, SentryRow } from '../model';
import type { StatusTone } from '../view/queue';

import { PANE_LIST, PANE_ROW } from './detail-pane';
import { StatusBadge } from './status-badge';

// The open `sentry` tickets with the triage run's verdict, each with what is left to do. None of it counts as waiting on you

const LINK = 'text-muted-foreground hover:text-foreground text-xs underline';

const verdictTone = (v: SentryRow['verdict']): StatusTone =>
  v === 'bug' ? 'bad' : v === 'transient' ? 'warn' : 'muted';

const stop = (e: MouseEvent) => e.stopPropagation();

/**
 * The columns that give way when the list is narrow, by the list's own width: a phone, or a
 * pane open beside it. Verdict, Issue, Fails and the links always stay
 */
export const HIDE = {
  release: '@max-5xl:hidden',
  tenant: '@max-4xl:hidden',
  todo: '@max-3xl:hidden'
} as const;

/** One line per ticket: the verdict, where it fails, and the links to the ticket and to Sentry; a click on the line opens its pane, a click on a link does not */
const Line = ({
  r,
  selected,
  onSelect
}: {
  r: SentryRow;
  selected: boolean;
  onSelect: (ticket: string) => void;
}) => {
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.id);
    }
  };
  return (
    <TableRow
      id={`sentry-row-${r.id}`}
      tabIndex={0}
      className="cursor-pointer"
      data-ticket={r.id}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(r.id)}
      onKeyDown={key}
    >
      <TableCell className="verdict">
        {r.verdict === null ? (
          '–'
        ) : (
          <StatusBadge tone={verdictTone(r.verdict)}>{r.verdict}</StatusBadge>
        )}
      </TableCell>
      <TableCell className="short-id text-muted-foreground font-mono text-xs font-semibold">
        {r.shortId ?? '–'}
      </TableCell>
      <TableCell className={`tenant text-muted-foreground ${HIDE.tenant}`}>
        {r.tenant ?? '–'}
      </TableCell>
      <TableCell
        className={`release text-muted-foreground font-mono text-xs ${HIDE.release}`}
      >
        {r.release ?? '–'}
      </TableCell>
      {/* What fails, from the title without its short id; never narrower than a few words */}
      <TableCell className="what w-full max-w-0">
        {/* The div holds the minimum: browsers differ on min-width on a table cell */}
        <div className="min-w-40 truncate">
          {r.shortId ? r.title.slice(r.shortId.length + 1).trim() : r.title}
        </div>
      </TableCell>
      <TableCell
        className={`todo text-muted-foreground text-xs whitespace-normal ${HIDE.todo}`}
      >
        {r.todo}
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <a
            className={LINK}
            href={r.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={stop}
          >
            {r.id}
          </a>
          {r.sentryUrl ? (
            <a
              className={LINK}
              href={r.sentryUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={stop}
            >
              Sentry
            </a>
          ) : null}
        </span>
      </TableCell>
    </TableRow>
  );
};

/** The Sentry page: a table of the `sentry` tickets and the pane of the selected one beside it, or an empty state while none is open */
export const SentryPage = ({
  m,
  selected,
  onSelect,
  pane
}: {
  m: Model;
  selected: string | null;
  onSelect: (ticket: string) => void;
  /** The pane of the selected ticket; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
}) => {
  if (!m.sentry.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No Sentry tickets</EmptyTitle>
          <EmptyDescription>
            {m.runs
              ? 'The triage run opens one for each new production issue.'
              : 'Loading…'}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const open = selected !== null && pane !== null;
  return (
    <div className={PANE_ROW}>
      <div className={cn(PANE_LIST, 'gap-3', open && 'max-xl:hidden')}>
        <Card className="ring-border gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Verdict</TableHead>
                <TableHead>Issue</TableHead>
                <TableHead className={HIDE.tenant}>Tenant</TableHead>
                <TableHead className={HIDE.release}>Release</TableHead>
                <TableHead>Fails</TableHead>
                <TableHead className={HIDE.todo}>To do</TableHead>
                <TableHead>Links</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {m.sentry.map((r) => (
                <Line
                  key={r.id}
                  r={r}
                  selected={selected === r.id}
                  onSelect={onSelect}
                />
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>
      {open ? pane : null}
    </div>
  );
};
