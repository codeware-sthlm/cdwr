import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { Tabs, TabsTrigger } from '@codeware/shared/ui/shadcn/components/tabs';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { Bot } from 'lucide-react';
import type { ReactNode } from 'react';

import { RUN_COST_WARN_USD } from '../constants';
import { NONE, elapsed, usd } from '../format';
import type { Model } from '../model';
import {
  AGENT_TABS,
  AGENT_TAB_TITLE,
  type AgentTab,
  type DeskState
} from '../state';
import {
  type HostRow,
  type RunRow,
  hostRows,
  runOpen,
  runRows
} from '../view/agent';

import {
  PlanBody,
  RunsFigures,
  SchedulerBody,
  SessionBody,
  TimersBody
} from './agent-tabs';
import { CpuDay, PrsMeter, percent } from './capacity';
import { CmdButton, ControlStatus } from './controls';
import { OpenRow } from './desk-table';
import { PageColumn, PaneList, PaneRow } from './detail-pane';
import { EffortBody, ShippedBody } from './effort-tabs';
import { FlowBody } from './flow-tab';
import { AgentControls, type HealthActions, HealthStats } from './health';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';
import { TabPanel, TabStrip } from './tab-panel';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  onTab: (tab: AgentTab) => void;
  /** Opens the pane of a run or a host; the pane's own close sends null */
  onSelect: (id: string) => void;
  /** Opens Queue › Open PRs: the limit meter's */
  onFlight: () => void;
  /** The controls of the header and the Scheduler tab */
  actions: HealthActions;
  /** The Flow tab's: opens Needs you, opens a ticket's pane, dismisses a finding */
  flow: {
    onNeeds: () => void;
    onTicket: (id: string) => void;
    onDismiss: (finding: string, note: string) => void;
  };
  /** The problems and the frozen label, drawn above the tabs */
  problems: ReactNode;
  /** The desk is frozen: the header and the tabs get a dashed muted rule and the frozen label as their description, as their figures may be stale */
  frozen: boolean;
  /** The pane of the selected run or host; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

/** The page's header: the PR limit meter, and Pause and Run now when the desk can send */
export const AgentHeader = ({
  m,
  onFlight,
  actions
}: Pick<Props, 'm' | 'onFlight' | 'actions'>) => {
  const c = m.controls;
  return (
    <Card
      className="gap-4 px-4 py-3 ring-border md:flex-row md:items-center"
      data-agent-header=""
    >
      <div className="md:flex-1">
        <PrsMeter m={m} onOpen={onFlight} />
        {m.limits.hold ? (
          <p className="mt-1 text-xs text-muted-foreground" data-usage-hold="">
            Held: {m.limits.hold.group}, {m.limits.hold.text}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        {c && m.runs ? (
          <>
            <CmdButton
              cmd={c.paused ? 'resume' : 'pause'}
              label={c.paused ? 'Resume' : 'Pause'}
              view={c.states.pause}
              onClick={() => actions.pause(c.paused ? 'resume' : 'pause')}
            />
            <CmdButton
              cmd="run"
              label="Run now"
              view={c.states.run}
              onClick={actions.run}
            />
            <ControlStatus view={c.states.pause} />
            <ControlStatus view={c.states.run} />
          </>
        ) : m.runs ? (
          <span className="text-xs text-muted-foreground">
            {m.limits.paused ? 'Queue paused' : 'Queue running'} · read-only
          </span>
        ) : null}
      </div>
    </Card>
  );
};

const RunsTable = ({
  rows,
  now,
  selected,
  onSelect
}: {
  rows: readonly RunRow[];
  now: Date;
  selected: string | null;
  onSelect: (id: string) => void;
}) => (
  <Table label="Runs">
    <TableHeader>
      <TableRow>
        <TableHead>When</TableHead>
        <TableHead>Outcome</TableHead>
        <TableHead>Ticket</TableHead>
        <TableHead>Took</TableHead>
        <TableHead className="text-right max-lg:hidden">Cost</TableHead>
        <TableHead className="text-right max-lg:hidden">Turns</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((r) => (
        <OpenRow
          key={r.id}
          id={r.id}
          selected={selected === r.id}
          onSelect={onSelect}
          data={{ 'data-run': r.id }}
        >
          <TableCell className="font-mono text-xs text-muted-foreground">
            {r.when}
          </TableCell>
          <TableCell className="max-w-0 whitespace-normal">
            <StatusBadge tone={r.tone}>{r.outcome}</StatusBadge>
            {r.detail ? (
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {r.detail}
              </div>
            ) : null}
          </TableCell>
          <TableCell className="font-mono text-xs">
            {r.ticket ?? NONE}
          </TableCell>
          <TableCell className="font-mono text-xs text-muted-foreground">
            {r.durationMs !== null
              ? elapsed(r.durationMs)
              : runOpen(r, now)
                ? 'running'
                : NONE}
          </TableCell>
          <TableCell
            className={cn(
              'text-right font-mono text-xs tabular-nums max-lg:hidden',
              r.costUsd !== null && r.costUsd > RUN_COST_WARN_USD
                ? 'text-warn-text'
                : 'text-muted-foreground'
            )}
            data-cost=""
          >
            {r.costUsd === null ? NONE : usd(r.costUsd, 2)}
          </TableCell>
          <TableCell
            className="text-right font-mono text-xs text-muted-foreground tabular-nums max-lg:hidden"
            data-turns=""
          >
            {r.turns === null ? NONE : r.turns}
          </TableCell>
        </OpenRow>
      ))}
    </TableBody>
  </Table>
);

const share = (x: number | null): string => (x === null ? NONE : percent(x));

const HostsTable = ({
  rows,
  selected,
  onSelect
}: {
  rows: readonly HostRow[];
  selected: string | null;
  onSelect: (id: string) => void;
}) => (
  <Table label="Hosts">
    <TableHeader>
      <TableRow>
        <TableHead>Host</TableHead>
        <TableHead>State</TableHead>
        <TableHead>Heartbeat</TableHead>
        <TableHead>CPU</TableHead>
        <TableHead className="max-lg:hidden">Memory</TableHead>
        <TableHead className="max-lg:hidden">Disk</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((h) => (
        <OpenRow
          key={h.id}
          id={h.id}
          selected={selected === h.id}
          onSelect={onSelect}
          data={{ 'data-host': h.id }}
        >
          <TableCell>
            <div className="font-mono font-semibold">{h.id}</div>
            <div className="text-xs text-muted-foreground">
              {h.kind === 'nuc' ? 'runs the queue' : 'attended sessions'}
            </div>
          </TableCell>
          <TableCell>
            <StatusBadge tone={h.tone}>{h.state}</StatusBadge>
          </TableCell>
          <TableCell className="font-mono text-xs text-muted-foreground">
            {h.ageMin === null ? NONE : `${shortAge(h.ageMin)} ago`}
          </TableCell>
          <TableCell className="font-mono text-xs">{share(h.cpu)}</TableCell>
          <TableCell className="font-mono text-xs max-lg:hidden">
            {share(h.memory)}
          </TableCell>
          <TableCell className="font-mono text-xs max-lg:hidden">
            {share(h.disk)}
          </TableCell>
        </OpenRow>
      ))}
    </TableBody>
  </Table>
);

/** A tab's body in a card */
const BodyCard = ({ children }: { children: ReactNode }) => (
  <Card className="gap-3 px-4 py-4 ring-border" data-agent-body="">
    {children}
  </Card>
);

const TabBody = ({
  tab,
  m,
  state,
  now,
  onSelect,
  actions,
  flow
}: Pick<Props, 'm' | 'state' | 'now' | 'onSelect' | 'actions' | 'flow'> & {
  tab: AgentTab;
}) => {
  const selected = state.ui.agentId;
  switch (tab) {
    case 'session':
      return (
        <BodyCard>
          <SessionBody m={m} state={state} now={now} onTicket={flow.onTicket} />
        </BodyCard>
      );
    case 'runs': {
      const rows = runRows(m);
      return (
        <>
          {m.runs ? <RunsFigures m={m} /> : null}
          <Card className="gap-0 py-0 ring-border">
            {!m.runs ? (
              <Loading />
            ) : rows.length ? (
              <RunsTable
                rows={rows}
                now={now}
                selected={selected}
                onSelect={onSelect}
              />
            ) : (
              <Nothing title="No run did anything yet" icon={<Bot />} />
            )}
          </Card>
        </>
      );
    }
    case 'scheduler':
      return (
        <>
          <BodyCard>
            <SchedulerBody m={m} />
          </BodyCard>
          <AgentControls m={m} a={actions} now={now} />
        </>
      );
    case 'timers':
      return (
        <BodyCard>
          <TimersBody m={m} />
        </BodyCard>
      );
    case 'plan':
      return (
        <BodyCard>
          <PlanBody m={m} state={state} now={now} actions={actions.hold} />
        </BodyCard>
      );
    case 'effort':
      return (
        <BodyCard>
          <EffortBody state={state} now={now} />
        </BodyCard>
      );
    case 'shipped':
      return (
        <BodyCard>
          <ShippedBody state={state} now={now} />
        </BodyCard>
      );
    case 'flow':
      return <FlowBody state={state} now={now} {...flow} />;
    case 'hosts': {
      const rows = hostRows(m);
      return (
        <>
          <HealthStats m={m} />
          {/* CpuDay draws nothing below two samples, and its card neither */}
          {m.cpuDay && m.cpuDay.points.length >= 2 ? (
            <Card className="px-4 py-3 ring-border">
              <CpuDay m={m} />
            </Card>
          ) : null}
          <Card className="gap-0 py-0 ring-border">
            {rows.length ? (
              <HostsTable rows={rows} selected={selected} onSelect={onSelect} />
            ) : (
              <Nothing title="No host has reported yet" icon={<Bot />} />
            )}
          </Card>
        </>
      );
    }
  }
};

/**
 * How a frozen header and tabs read as stale, as props for the element: the desk's dashed muted
 * look for unknown things, at full text contrast. A group, since a screen reader announces a
 * description on entering one, never on a plain div
 */
const frozenProps = (frozen: boolean) =>
  frozen
    ? {
        className:
          'frozen border-l-2 border-dashed border-muted-foreground pl-3',
        role: 'group',
        'aria-describedby': 'frozen-label'
      }
    : {};

/** The Agent page: the limit and effort in the header, a tab per view of the agent, and the pane of the selected run or host beside it */
export const AgentPage = ({
  m,
  state,
  now,
  onTab,
  onSelect,
  onFlight,
  actions,
  flow,
  problems,
  frozen,
  pane
}: Props) => {
  const tab = state.ui.agentTab;
  const selected = state.ui.agentId !== null && pane !== null;
  return (
    <PageColumn className="min-w-0">
      {problems}
      <div {...frozenProps(frozen)}>
        <AgentHeader m={m} onFlight={onFlight} actions={actions} />
      </div>
      <PaneRow {...frozenProps(frozen)}>
        <PaneList
          className={cn(
            'gap-3',
            // A pane takes the whole page on a screen too narrow to hold both
            selected && 'max-xl:hidden'
          )}
        >
          <Tabs
            value={tab}
            onValueChange={(v) => {
              const next = AGENT_TABS.find((t) => t === v);
              if (next) onTab(next);
            }}
          >
            <TabStrip tab={tab}>
              {AGENT_TABS.map((t) => (
                <TabsTrigger key={t} value={t} data-tab={t} className="px-3">
                  {AGENT_TAB_TITLE[t]}
                </TabsTrigger>
              ))}
            </TabStrip>
            {/* The selected body is the tab's panel, so its trigger's aria-controls names it */}
            <TabPanel tab={tab} className="flex min-w-0 flex-col gap-3">
              <TabBody
                tab={tab}
                m={m}
                state={state}
                now={now}
                onSelect={onSelect}
                actions={actions}
                flow={flow}
              />
            </TabPanel>
          </Tabs>
        </PaneList>
        {selected ? pane : null}
      </PaneRow>
    </PageColumn>
  );
};
