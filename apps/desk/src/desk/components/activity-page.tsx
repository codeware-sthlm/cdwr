import { Card } from '@codeware/shared/ui/shadcn/components/card';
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
import { Tabs, TabsTrigger } from '@codeware/shared/ui/shadcn/components/tabs';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { ACTIVITY_STALE_MIN, AGENT_AVATAR } from '../constants';
import { NONE, ageText, dayTime, plural } from '../format';
import { type Model, activityMissing } from '../model';
import {
  ACTIVITY_TABS,
  ACTIVITY_TAB_TITLE,
  type ActivityTab,
  type DeskState,
  type NoticeFilter
} from '../state';
import type { NoticeLevel } from '../types';
import { isTicketId } from '../view/ids';

import { PaneList, PaneRow } from './detail-pane';
import { IdLink, Inline } from './links';
import { NightTab } from './night-tab';
import { StatusBadge } from './status-badge';
import { TabPanel, TabStrip } from './tab-panel';

const NO_ACTIVITY =
  'No activity yet. The scheduler publishes it after its next run.';

const NOTICE_FILTERS: readonly (readonly [NoticeFilter, string])[] = [
  ['all', 'All'],
  ['urgent', 'Urgent'],
  ['action', 'Action'],
  ['info', 'Info']
];

const NOTICE_STATE: Record<string, string> = {
  forwarded: 'sent',
  held: 'held',
  pending: 'pending'
};

const noticeLevel = (level: string): NoticeLevel | null =>
  level === 'urgent' || level === 'action' || level === 'info' ? level : null;

/** Who made a change: the agent and the scheduler as pills, anyone else as their name */
const Actor = ({ a }: { a: string }) =>
  a === 'agent' ? (
    <StatusBadge tone="info">
      <img
        className="-ml-1 inline-block size-3.5 flex-none rounded-full"
        src={AGENT_AVATAR}
        alt=""
      />
      agent
    </StatusBadge>
  ) : a === 'scheduler' ? (
    <StatusBadge tone="review">{a}</StatusBadge>
  ) : a === 'unknown' ? (
    <span className="text-muted-foreground">unknown</span>
  ) : (
    a
  );

/** The Updated line, in the warning colour once it's older than ACTIVITY_STALE_MIN: the scheduler stops while the Mac sleeps */
const ActivityHead = ({ m, header }: { m: Model; header: string }) => {
  const age = m.activityAge;
  const warning =
    age !== null && age > ACTIVITY_STALE_MIN
      ? `The scheduler hasn't published for ${ageText(age)}. It stops while the Mac sleeps.`
      : '';
  return (
    <span
      className={warning ? 'font-semibold text-warn-text' : ''}
      title={warning}
    >
      {header}
    </span>
  );
};

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  tab: ActivityTab;
  onTab: (tab: ActivityTab) => void;
  /** The ticket the activity is narrowed to, `all` or a COD id */
  onFilter: (ticket: string) => void;
  onNoticeFilter: (filter: NoticeFilter) => void;
  selected: string | null;
  /** Opens the pane of a ticket; the pane's own close sends null */
  onSelect: (ticket: string) => void;
  /** The pane of the selected ticket; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

const Note = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-6 text-sm text-muted-foreground">{children}</p>
);

/** The time of a row, in mono digits */
const When = ({
  dateTime,
  children
}: {
  dateTime?: string;
  children: ReactNode;
}) => (
  <time
    className="font-mono text-xs text-muted-foreground tabular-nums"
    dateTime={dateTime}
  >
    {children}
  </time>
);

/** A row that opens its ticket's pane; one without a ticket opens nothing */
const rowProps = (
  ticket: string | null,
  selected: string | null,
  onSelect: (ticket: string) => void
) => {
  if (ticket === null || !isTicketId(ticket)) return {};
  return {
    tabIndex: 0,
    className: 'cursor-pointer',
    'data-ticket': ticket,
    'data-state': selected === ticket ? 'selected' : undefined,
    'aria-current': selected === ticket ? ('true' as const) : undefined,
    onClick: (e: MouseEvent) => {
      // A link in the row goes where it points
      if (!(e.target instanceof Element && e.target.closest('a')))
        onSelect(ticket);
    },
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      if (
        e.target === e.currentTarget &&
        (e.key === 'Enter' || e.key === ' ')
      ) {
        e.preventDefault();
        onSelect(ticket);
      }
    }
  };
};

const ActivityTable = ({
  m,
  state,
  selected,
  onFilter,
  onSelect
}: Pick<Props, 'm' | 'state' | 'selected' | 'onFilter' | 'onSelect'>) => {
  const { activity } = state.data;
  if (!activity) return <Note>The activity table hasn&apos;t loaded yet.</Note>;
  if (activityMissing(activity)) return <Note>{NO_ACTIVITY}</Note>;
  const tickets = [
    ...new Set(activity.rows.map((r) => r.ticket).filter(isTicketId))
  ].sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  // A filter on a ticket that has left the window shows everything
  const picked = tickets.includes(state.ui.actFilter)
    ? state.ui.actFilter
    : 'all';
  const rows =
    picked === 'all'
      ? activity.rows
      : activity.rows.filter((r) => r.ticket === picked);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Select value={picked} onValueChange={onFilter}>
          <SelectTrigger aria-label="Filter by ticket">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Ticket: all</SelectItem>
            {tickets.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span>{plural(rows.length, 'event', 'events')}</span>
      </div>
      {activity.dropped ? (
        <p className="text-xs text-muted-foreground">{activity.dropped}</p>
      ) : null}
      <Card className="gap-0 py-0 ring-border">
        {rows.length ? (
          <Table label="Activity">
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Ticket</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, n) => (
                <TableRow key={n} {...rowProps(r.ticket, selected, onSelect)}>
                  <TableCell>
                    <When>{r.when}</When>
                  </TableCell>
                  <TableCell>
                    <IdLink id={r.ticket} />
                  </TableCell>
                  <TableCell>
                    <Actor a={r.actor} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Inline text={r.change.replace(/\*\*/g, '')} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Note>No events for this ticket in the window.</Note>
        )}
      </Card>
      <p className="text-xs text-muted-foreground">
        From Linear&apos;s issue history of tickets that carried an{' '}
        <code>agent:*</code> label, and the scheduler&apos;s own runs. The agent
        writes as the queue&apos;s own Linear app user, and those changes say{' '}
        <b>agent</b>; so do older comments starting <code>**Agent</code>, from
        when it wrote as Håkan. Other changes carry their author&apos;s name.
        Updated <ActivityHead m={m} header={activity.header} />.
      </p>
    </>
  );
};

const NoticesTable = ({
  state,
  now,
  selected,
  onNoticeFilter,
  onSelect
}: Pick<
  Props,
  'state' | 'now' | 'selected' | 'onNoticeFilter' | 'onSelect'
>) => {
  const { notices } = state.data;
  const { noticeFilter } = state.ui;
  if (!notices) return <Note>The notices haven&apos;t loaded yet.</Note>;
  const shown = notices.filter(
    (n) => noticeFilter === 'all' || noticeLevel(n.level) === noticeFilter
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Select
          value={noticeFilter}
          onValueChange={(v) => {
            const next = NOTICE_FILTERS.find(([f]) => f === v);
            if (next) onNoticeFilter(next[0]);
          }}
        >
          <SelectTrigger aria-label="Filter by level">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {NOTICE_FILTERS.map(([f, label]) => (
              <SelectItem key={f} value={f}>
                {f === 'all' ? 'Level: all' : label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span>{plural(shown.length, 'notice', 'notices')}</span>
      </div>
      <Card className="gap-0 py-0 ring-border">
        {shown.length ? (
          <Table label="Notices">
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Level</TableHead>
                <TableHead className="max-lg:hidden">Source</TableHead>
                <TableHead>Ticket</TableHead>
                <TableHead>Notice</TableHead>
                <TableHead>State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((n) => (
                <TableRow
                  key={n.id}
                  {...rowProps(n.ticket, selected, onSelect)}
                >
                  <TableCell>
                    <When dateTime={n.at}>
                      {dayTime(Date.parse(n.at), now.getTime())}
                    </When>
                  </TableCell>
                  <TableCell>{n.level}</TableCell>
                  <TableCell className="max-lg:hidden">
                    {n.source ?? NONE}
                  </TableCell>
                  <TableCell>
                    <IdLink id={n.ticket ?? ''} />
                  </TableCell>
                  <TableCell className="whitespace-normal">{n.text}</TableCell>
                  <TableCell>{NOTICE_STATE[n.state] ?? n.state}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Note>No notices match this filter.</Note>
        )}
      </Card>
    </>
  );
};

/** The Activity page: the agent's activity, the Slack notices and the last 12 hours of flow on three tabs, and the pane of the selected ticket beside them */
export const ActivityPage = ({
  m,
  state,
  now,
  tab,
  onTab,
  onFilter,
  onNoticeFilter,
  selected,
  onSelect,
  pane
}: Props) => {
  const open = selected !== null && pane !== null;
  return (
    <PaneRow>
      <PaneList
        className={cn(
          // A pane takes the whole page on a screen too narrow to hold both
          open && 'max-xl:hidden'
        )}
      >
        <Tabs
          className="gap-3"
          value={tab}
          onValueChange={(v) => {
            const next = ACTIVITY_TABS.find((t) => t === v);
            if (next) onTab(next);
          }}
        >
          <TabStrip tab={tab}>
            {ACTIVITY_TABS.map((t) => (
              <TabsTrigger key={t} value={t} data-tab={t} className="px-3">
                {ACTIVITY_TAB_TITLE[t]}
              </TabsTrigger>
            ))}
          </TabStrip>
          <TabPanel tab={tab} className="flex min-w-0 flex-col gap-3">
            {tab === 'activity' ? (
              <ActivityTable
                m={m}
                state={state}
                selected={selected}
                onFilter={onFilter}
                onSelect={onSelect}
              />
            ) : tab === 'night' ? (
              <NightTab
                state={state}
                now={now}
                selected={selected}
                onSelect={onSelect}
              />
            ) : (
              <NoticesTable
                state={state}
                now={now}
                selected={selected}
                onNoticeFilter={onNoticeFilter}
                onSelect={onSelect}
              />
            )}
          </TabPanel>
        </Tabs>
      </PaneList>
      {open ? pane : null}
    </PaneRow>
  );
};
