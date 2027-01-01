import {
  Alert,
  AlertDescription,
  AlertTitle
} from '@codeware/shared/ui/shadcn/components/alert';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { REFRESH_MS } from '../../data';
import { CLOSED_WINDOW_DAYS, IDEA_WINDOW_DAYS } from '../../linear';
import { ACTIVITY_STALE_MIN, GH_COMMIT, LIMIT, STUCK_MIN } from '../constants';
import { NONE, ageText, hhmm, planWhen, seenAgo, usd } from '../format';
import type { LiveSession } from '../live';
import { DETAIL_STALE_MS, HANDOFF_STALE_MS, REASON_STALE_MS } from '../load';
import {
  type Limits,
  type Model,
  type PlanWindow,
  USAGE_KINDS,
  type UsageKind,
  projectionCounts
} from '../model';
import type { DeskState } from '../state';
import type { Job, PlanHold } from '../types';
import {
  HOLD_FIELDS,
  HOLD_RANGE,
  type HoldField,
  busy,
  holdRefusal
} from '../view/controls';
import { hostName, sessionLabel } from '../view/labels';
import { type Part, headline } from '../view/session';

import { percent } from './capacity';
import { Gauge, Sparkline } from './charts';
import { ControlStatus, StepGroup } from './controls';
import { type DeskColumn, OpenRow, cells, heads } from './desk-table';
import type { HealthActions } from './health';
import { IdLink, Inline, PrLink, Prn } from './links';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

// The Agent page's session, scheduler, timers and plan usage bodies

type BodyProps = { m: Model; state: DeskState; now: Date };

const MINUTE_MS = 60 * 1000;

const DEPLOY = <code>cdwr agent deploy --host agent-host</code>;

/** A headline's parts: text, ticket ids, PRs and code */
export const Parts = ({ parts }: { parts: Part[] }) => (
  <>
    {parts.map((p, i) =>
      typeof p === 'string' ? (
        p
      ) : 'id' in p ? (
        <IdLink key={i} id={p.id} inline />
      ) : 'prn' in p ? (
        <Prn key={i} n={p.prn} tone={p.tone} />
      ) : 'pr' in p ? (
        <PrLink key={i} n={p.pr} inline />
      ) : (
        <code key={i}>{p.code}</code>
      )
    )}
  </>
);

/** A titled block of a body */
const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="text-sm font-semibold">{title}</h3>
    {children}
  </section>
);

/** A muted note under a block */
const Rule = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);

/** A line that asks for something to be done */
const Warning = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-warn-text">{children}</p>
);

/** A list of bold terms, each over a muted explanation */
const Terms = ({ children }: { children: ReactNode }) => (
  <ul className="flex flex-col gap-2">{children}</ul>
);

const Term = ({ name, children }: { name: string; children: ReactNode }) => (
  <li className="grid gap-0.5">
    <b className="text-sm font-semibold">{name}</b>
    <span className="text-xs text-muted-foreground">{children}</span>
  </li>
);

/** A term and its value per line */
const Facts = ({ rows }: { rows: readonly [string, ReactNode][] }) => (
  <dl className="grid grid-cols-3 gap-x-4 gap-y-1.5 text-sm">
    {rows.map(([label, value]) => (
      <div key={label} className="col-span-3 grid grid-cols-subgrid">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="col-span-2 min-w-0 wrap-anywhere">{value}</dd>
      </div>
    ))}
  </dl>
);

/** A number over a muted label */
const Figure = ({ value, label }: { value: string; label: string }) => (
  <div className="grid gap-0.5">
    <b className="text-lg leading-none font-semibold tabular-nums">{value}</b>
    <span className="text-xs text-muted-foreground">{label}</span>
  </div>
);

/** A `sha-abc1234` linked to its commit on GitHub */
const ShaLink = ({ sha }: { sha: string }) => (
  <a
    className="font-mono text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    href={GH_COMMIT + sha.slice(4)}
    target="_blank"
    rel="noopener noreferrer"
  >
    {sha}
  </a>
);

/** A host's live session, or the host alone when it runs nothing */
type HostSessionRow = { host: string; session: LiveSession | null };

export const hostColumns: DeskColumn<HostSessionRow>[] = [
  {
    key: 'host',
    label: 'Host',
    cellClassName: 'font-semibold',
    cell: (r) => r.host
  },
  {
    key: 'ticket',
    label: 'Ticket',
    cellClassName: (r) =>
      cn('font-mono text-xs', !r.session && 'text-muted-foreground'),
    cell: (r) =>
      r.session
        ? `${r.session.ticket ?? 'no ticket'}${r.session.parked.length > 0 ? ` · parked ${r.session.parked.join(', ')}` : ''}`
        : 'nothing running'
  },
  {
    key: 'kind',
    label: 'Kind',
    hideBelow: 'sm',
    cellClassName: 'text-xs',
    cell: (r) => r.session?.kind
  },
  {
    key: 'ran',
    label: 'Ran',
    hideBelow: 'sm',
    cellClassName: 'font-mono text-xs text-muted-foreground',
    cell: (r) =>
      r.session &&
      (r.session.ranMin === null ? NONE : shortAge(r.session.ranMin))
  },
  {
    key: 'heartbeat',
    label: 'Heartbeat',
    cellClassName: 'font-mono text-xs text-muted-foreground',
    cell: (r) => {
      if (!r.session) return null;
      const ago = `${shortAge(r.session.ageMin)} ago`;
      return r.session.ageMin >= STUCK_MIN ? (
        <StatusBadge tone="warn">{ago}</StatusBadge>
      ) : (
        ago
      );
    }
  }
];

export const SessionBody = ({
  m,
  state,
  now,
  onTicket
}: BodyProps & {
  /** Opens a ticket's pane; a session row that holds one calls it */
  onTicket: (id: string) => void;
}) => {
  const s = m.session;
  const h = headline(m, state.details, now);
  const facts: [string, ReactNode][] = s
    ? [
        [
          'State',
          <>
            {sessionLabel(s.state)}
            {s.detail ? ' · ' + s.detail : ''}
          </>
        ],
        ['Ticket', s.ticket ? <IdLink id={s.ticket} /> : 'none claimed'],
        [
          'Last seen',
          s.lastSeen
            ? new Date(s.lastSeen).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
              }) +
              ' · ' +
              seenAgo(s.lastSeen, now)
            : NONE
        ]
      ]
    : [];
  if (s?.id) facts.push(['Session', <code key="id">{s.id.slice(0, 8)}</code>]);
  return (
    <>
      <Group title="Hosts">
        {state.data.sessions !== null &&
        m.hosts.length &&
        !m.hostSessions.length ? (
          <Rule>No live session on any host.</Rule>
        ) : null}
        {state.data.sessions === null ? (
          // Host metrics can name a host before the sessions are read; it would read as idle
          <Loading />
        ) : m.hosts.length ? (
          <Table label="Hosts">
            <TableHeader>
              <TableRow>{heads(hostColumns)}</TableRow>
            </TableHeader>
            <TableBody>
              {m.hosts
                .flatMap((x): HostSessionRow[] =>
                  x.sessions.length
                    ? x.sessions.map((session) => ({ host: x.host, session }))
                    : [{ host: x.host, session: null }]
                )
                .map((row) =>
                  row.session?.ticket ? (
                    <OpenRow
                      key={row.session.id}
                      id={row.session.ticket}
                      rowId={`agent-session-${row.session.id}`}
                      selected={false}
                      onSelect={onTicket}
                      data={{ 'data-session': row.session.id }}
                    >
                      {cells(hostColumns, row)}
                    </OpenRow>
                  ) : (
                    <TableRow key={row.session?.id ?? row.host}>
                      {cells(hostColumns, row)}
                    </TableRow>
                  )
                )}
            </TableBody>
          </Table>
        ) : (
          <Nothing title="No live session on any host." />
        )}
      </Group>
      <Group title="Now">
        {m.runs ? (
          <div className="text-base font-semibold wrap-anywhere">
            <Parts parts={h.text} />
          </div>
        ) : (
          <Loading label="Loading the runs…" />
        )}
        {h.note.length ? (
          <Rule>
            <Parts parts={h.note} />
          </Rule>
        ) : null}
      </Group>
      {s ? (
        <Group title="Heartbeat">
          <Facts rows={facts} />
        </Group>
      ) : null}
      <Group title="What the states mean">
        <Terms>
          <Term name="Live">
            Hooks stamped the session recently. <i>working</i> runs tools,{' '}
            <i>polling</i> waits in <code>wait.sh</code> for the queue to
            change, which costs no turns.
          </Term>
          <Term name="Stuck">
            Polling for {STUCK_MIN} min or more while the queue has work for it:
            its wait missed the change. Type anything in its terminal.
          </Term>
          <Term name="Waits on you">
            A permission prompt or an idle prompt in the terminal. Nothing moves
            until you answer it.
          </Term>
          <Term name="Stopped">
            The session ended its turn or exited. With work waiting, the
            scheduler starts an implementing session on its next run.
          </Term>
          <Term name="No session">
            No work-queue session registered on this Mac.
          </Term>
        </Terms>
      </Group>
      <Rule>
        From the queue view the scheduler publishes on every run that changes
        it, so it is as fresh as the last run and stops while the Mac sleeps.{' '}
        <code>cdwr agent status</code> shows the same.
      </Rule>
    </>
  );
};

/** "Container · sha-9c7a20d" (the commit links to GitHub), "Mac · launchd", or nothing before the line says */
const HostName = ({ job }: { job: Job }) =>
  job.host ? (
    <>
      {hostName(job.host)}
      {job.rev ? (
        <>
          {' · '}
          <ShaLink sha={job.rev} />
        </>
      ) : null}
    </>
  ) : null;

/** What to do about scripts that differ from main: pull a newer image, or reinstall on the Mac */
const UpdateHint = ({ job }: { job: Job }) =>
  job.host === 'container' ? (
    <>run {DEPLOY}</>
  ) : (
    <>
      run <code>cdwr agent install</code>
    </>
  );

const JobText = ({ job }: { job: Job | null | undefined }) =>
  !job ? (
    <>
      Not reported yet. The installed run.sh predates the Job line: run{' '}
      <code>cdwr agent install</code>.
    </>
  ) : job.install === 'stale' ? (
    <>
      {job.line}. The {job.host === 'container' ? "image's" : 'installed'} copy
      differs from main{job.items ? ` (${job.items})` : ''}:{' '}
      <UpdateHint job={job} />.
    </>
  ) : job.install === 'unknown' ? (
    <>{job.line}. The scheduler couldn&apos;t read origin/main to compare.</>
  ) : (
    job.line
  );

export const SchedulerBody = ({ m }: Pick<BodyProps, 'm'>) => {
  if (!m.runs) return <Loading label="Loading the runs…" />;
  const last = m.runs.last;
  const job = m.runs.job;
  const jobTone =
    !job || job.install === 'stale'
      ? 'text-warn-text'
      : 'text-muted-foreground';
  return (
    <>
      {last ? (
        <Group title="Last run">
          <p
            className={cn(
              'text-sm',
              m.schedulerStale ? 'text-warn-text' : 'text-muted-foreground'
            )}
          >
            {`${last.when} · ${last.outcome}`}
            {m.schedulerStale ? (
              <>
                . Nothing for {Math.floor(m.lastRunAge ?? 0)} hours: check that
                the Mac is awake, and <code>cdwr agent status</code> for a
                paused or unloaded job.
              </>
            ) : null}
          </p>
        </Group>
      ) : null}
      <Group title="Job">
        {job ? (
          <Facts
            rows={[
              ...(job.host
                ? [
                    ['Runs on', <HostName key="host" job={job} />] as [
                      string,
                      ReactNode
                    ]
                  ]
                : []),
              ...(job.host === 'container' && !job.rev
                ? [
                    [
                      'Image',
                      <>
                        No commit on the Job line: a local build, or an image
                        built before it reported one. {DEPLOY} installs
                        main&apos;s.
                      </>
                    ] as [string, ReactNode]
                  ]
                : []),
              // In the value column, like the facts above it
              [
                'Schedule',
                <span key="schedule" className={jobTone}>
                  <JobText job={job} />
                </span>
              ]
            ]}
          />
        ) : (
          <p className={cn('text-sm', jobTone)}>
            <JobText job={job} />
          </p>
        )}
        {m.imageBehind ? (
          <Warning>
            agent-host runs <ShaLink sha={m.imageBehind.runs} />, main has{' '}
            <ShaLink sha={m.imageBehind.main} />: run {DEPLOY}.
          </Warning>
        ) : null}
      </Group>
      {m.deskBehind ? (
        <Group title="Desk">
          <Warning>
            This desk is <ShaLink sha={m.deskBehind.runs} />, main has{' '}
            <ShaLink sha={m.deskBehind.main} />:{' '}
            {m.web ? (
              <>run {DEPLOY} on the Mac, then reload this page</>
            ) : (
              <>
                run <code>cdwr agent desk install</code>
              </>
            )}
            .
          </Warning>
        </Group>
      ) : null}
      <Rule>
        Idle runs update the last-run and job lines at most once an hour. The
        scheduler plans new tickets itself. For answers, reviews and parked work
        it starts an implementing session when none is alive (
        <code>launched</code>, then <code>implemented</code>,{' '}
        <code>untried</code>, <code>interrupted</code>, <code>stopped</code>,{' '}
        <code>limited</code>, <code>cap</code> or <code>failed</code>). A
        problem is any outcome other than planned, idle, launched, implemented,
        untried, interrupted, stopped, limited, suggested, nothing or skip, for
        example a failed run or one that planned nothing. It turns the Agent
        health pill red until a later run goes well. <code>limited</code> is a
        run that hit the plan&apos;s session limit: no claude run starts until
        it resets, and the pill and the run row turn amber meanwhile. The runs
        themselves are on the Runs today sheet. Full logs:{' '}
        <code>cdwr agent logs</code>.
      </Rule>
    </>
  );
};

/** Today's runs that did something: how many, their median duration and how many failed */
export const RunsFigures = ({ m }: Pick<BodyProps, 'm'>) => {
  const t = m.runsToday;
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      <Figure value={String(t.count)} label="runs today" />
      <Figure
        value={t.medianMs === null ? NONE : shortAge(t.medianMs / 6e4)}
        label="median duration"
      />
      <Figure value={String(t.failed)} label="failed" />
    </div>
  );
};

type TimerRow = readonly [what: string, value: string, source: string];

// Kept by hand in step with run.sh, the work-queue skill and agent.logic.ts; only the interval is read live
const timerGroups = (m: Model): [string, TimerRow[]][] => {
  const min = m.runs?.job?.minutes;
  const assumed = min ? '' : ' (assumed: no Job line yet)';
  return [
    [
      'Scheduler (NUC container, run.sh)',
      [
        [
          'Scheduled run (a tick)',
          m.live
            ? `on events, fallback every ${m.runMinutes} min`
            : `every ${m.runMinutes} min`,
          `A tick is one run.sh pass: desk commands, the platform step, the PR watch and audit, then at most one launch. The NUC's container loop starts one on a Linear, GitHub or desk event (\`cdwr agent listen\`); RUN_INTERVAL_SECONDS (600 s) paces it without the listener, and a Mac's launchd job the same way. The live value comes from the Job line${assumed}`
        ],
        [
          'First run after install',
          'one interval later',
          'RunAtLoad is off; cdwr agent run starts one now'
        ],
        [
          'Next run',
          m.live
            ? `on events, fallback about ${m.nextRun ? hhmm(m.nextRun) : '?'}`
            : m.nextRun
              ? 'about ' + hhmm(m.nextRun)
              : 'unknown',
          'last run plus whole intervals; sleep shifts it'
        ],
        [
          'Runs table',
          'every run',
          'run.sh record_run, one row per run; a warn is a row of its own; the desk hides idle runs'
        ],
        [
          'Runs table history',
          '30 days, at most 500 runs',
          'the desk reads that window'
        ],
        [
          'Usage table',
          'at most once an hour',
          "run.sh record_usage runs `cdwr agent usage-record` from the planner's checkout"
        ],
        [
          'Activity table',
          'every run',
          "run.sh record_activity: 7 days, newest 200 events, from Linear's issue history via `cdwr agent activity`"
        ],
        [
          'Queue view',
          'every run',
          'run.sh, watch.jq `queue_view`; a change is written to queue_state at once'
        ],
        [
          'Daily suggestion',
          'first idle run after 06:00',
          'run.sh suggest_gate; AGENT_QUEUE_SUGGEST_DAYS between runs (0 switches it off), its own budget; each lane is topped up to its quota, full lanes hold the next reel'
        ],
        [
          'Implementing session',
          '$20 per run',
          'implement.sh `AGENT_QUEUE_IMPLEMENT_BUDGET_USD`; two launches that change nothing stop it for that ticket'
        ],
        ['Linear API call', '20 s timeout', 'run.sh curl -m 20'],
        [
          'Offline check',
          '5 s, before any Linear call',
          'lib.sh `offline`: no network (a dark wake from sleep) skips the run without a record'
        ],
        [
          'Lock called stale',
          'after 10 min',
          'STALE_LOCK_MS in agent.logic.ts, read by cdwr agent status'
        ]
      ]
    ],
    [
      'PR watch (every run)',
      [
        [
          'agent:review tickets watched',
          'open, or closed ≤ 14 days',
          'run.sh WATCHED query'
        ]
      ]
    ],
    [
      'Attended /work-queue (skill)',
      [
        [
          'Session heartbeat',
          'every tool call',
          'hooks stamp the session file; Stop and SessionEnd mark it stopped'
        ],
        [
          'Claim take-over',
          'after 2 h',
          'only for a session that left no heartbeat'
        ],
        [
          'Copilot and CI waits',
          'parked, polled every 60 s',
          'wait.sh wakes the session when the wait resolves'
        ],
        [
          'Limit',
          'open agent PRs, default ' + LIMIT,
          'hand-offs no longer count; they show for 14 days after merge'
        ]
      ]
    ],
    [
      'This page',
      [
        [
          'Linear refresh',
          `every ${REFRESH_MS / MINUTE_MS} min`,
          'ticket lists, the runs, usage and activity tables'
        ],
        [
          'Activity called stale',
          `after ${ACTIVITY_STALE_MIN} min`,
          'its Updated line turns the warning colour'
        ],
        [
          'Ticket details',
          `cached ${DETAIL_STALE_MS / 1000} s`,
          'plan progress and Next lines in the sheets'
        ],
        [
          'Suggestions',
          `every ${REFRESH_MS / MINUTE_MS} min`,
          `agent-idea tickets of the last ${IDEA_WINDOW_DAYS} days; the discard word of a cancelled one is its last comment, cached ${REASON_STALE_MS / MINUTE_MS} min`
        ],
        [
          'Hand-off ticks',
          `with each refresh, cached ${HANDOFF_STALE_MS / 1000} s`,
          "read from the ticket's PR ready comment, ahead of the scheduler; a newly merged ticket still waits for its run"
        ],
        [
          'Session stuck',
          `polling ≥ ${STUCK_MIN} min with work queued`,
          "its last heartbeat to the queue view's time; the band turns red"
        ],
        [
          'Scheduler silent',
          `after ${m.staleHours} h`,
          "2 h, or twice the interval plus an hour when that's longer"
        ],
        ['Run problems', 'last 24 h', 'until a later run goes well'],
        [
          'Titles of closed tickets',
          `closed ≤ ${CLOSED_WINDOW_DAYS} days`,
          'CLOSED_WINDOW_DAYS in linear.ts'
        ]
      ]
    ]
  ];
};

// A container of its own, so the rows stack by the width it gets wherever it is drawn.
// The Value and Source columns hide below `xl` and show on a list wide enough for three columns;
// on a narrower one they stack under What (`@xl:hidden`) instead
export const timerColumns: DeskColumn<TimerRow>[] = [
  {
    key: 'what',
    label: 'What',
    cellClassName: 'align-top font-medium whitespace-normal',
    cell: ([what, value, src]) => (
      <>
        {what}
        {/* On a narrow list the row stacks: Value, then Source, under What */}
        <div
          className="font-mono text-xs font-normal @xl:hidden"
          data-stack="value"
        >
          {value}
        </div>
        <div
          className="text-xs font-normal text-muted-foreground @xl:hidden"
          data-stack="source"
        >
          <Inline text={src} />
        </div>
      </>
    )
  },
  {
    key: 'value',
    label: 'Value',
    hideBelow: 'xl',
    cellClassName: 'align-top font-mono text-xs whitespace-normal',
    cell: ([, value]) => value
  },
  {
    key: 'source',
    label: 'Source',
    hideBelow: 'xl',
    cellClassName: 'align-top text-xs whitespace-normal text-muted-foreground',
    cell: ([, , src]) => <Inline text={src} />
  }
];

export const TimersBody = ({ m }: Pick<BodyProps, 'm'>) => (
  <div className="@container flex min-w-0 flex-col gap-3" data-timers>
    {timerGroups(m).map(([h, rows]) => (
      <Group title={h} key={h}>
        <Table label={h}>
          <TableHeader>
            <TableRow>{heads(timerColumns)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row[0]}>{cells(timerColumns, row)}</TableRow>
            ))}
          </TableBody>
        </Table>
      </Group>
    ))}
  </div>
);

const WINDOW_LABEL = { five_hour: '5-hour', seven_day: '7-day' };
const WINDOW_TITLE = {
  five_hour: `${WINDOW_LABEL.five_hour} window`,
  seven_day: `${WINDOW_LABEL.seven_day} window`
};

/** A figure's head: the title on its own line, then the number and a muted label */
const FigureHead = ({
  title,
  value,
  label,
  bad = false
}: {
  title: string;
  value: string;
  label: string;
  bad?: boolean;
}) => (
  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
    <h3 className="basis-full text-sm font-semibold">{title}</h3>
    <b
      className={cn(
        'text-lg leading-none font-semibold tabular-nums',
        bad && 'text-bad-text'
      )}
    >
      {value}
    </b>
    <span className="text-xs text-muted-foreground">{label}</span>
  </div>
);

const HOLD_LABEL = {
  background: 'Background holds at',
  work: 'Work holds at'
} as const satisfies Record<HoldField, string>;

/** Thresholds this close (in points) share one label */
const LABEL_GAP = 8;
/** A label this close to the right end of the bar sits against that edge, so it can't overflow */
const LABEL_EDGE = 5;

/** The numbers under the bar: one per threshold, one for both when they are close */
const tickLabels = (
  hold: PlanHold
): { key: string; at: number; text: string }[] =>
  hold.work - hold.background > LABEL_GAP
    ? HOLD_FIELDS.map((f) => ({ key: f, at: hold[f], text: `${hold[f]}` }))
    : [
        {
          key: 'both',
          at: (hold.background + hold.work) / 2,
          text:
            hold.background === hold.work
              ? `${hold.work}`
              : `${hold.background} · ${hold.work}`
        }
      ];

/** A window's bar with a tick and a number under it at each threshold; bare when the host reports none */
const ThresholdGauge = ({
  share,
  bad,
  projected,
  hold
}: {
  share: number;
  bad: boolean;
  /** Percent at the reset; null while it doesn't count */
  projected: number | null;
  hold: PlanHold | null;
}) => (
  <div className="grid gap-1">
    <div className="relative">
      <Gauge
        share={share}
        bad={bad}
        projected={
          projected === null
            ? undefined
            : {
                share: projected / 100,
                warn:
                  hold !== null &&
                  projected >= Math.min(hold.background, hold.work)
              }
        }
      />
      {hold
        ? HOLD_FIELDS.map((f) => (
            <span
              key={f}
              className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground"
              style={{ left: `${hold[f]}%` }}
              data-tick={f}
              title={`${HOLD_LABEL[f]} ${hold[f]}%`}
              aria-hidden="true"
            />
          ))
        : null}
    </div>
    {hold ? (
      <div className="relative h-4 text-xs text-muted-foreground tabular-nums">
        {tickLabels(hold).map(({ key, at, text }) => (
          <span
            key={key}
            className={cn(
              'absolute whitespace-nowrap',
              at >= 100 - LABEL_EDGE ? 'right-0' : '-translate-x-1/2'
            )}
            style={at < 100 - LABEL_EDGE ? { left: `${at}%` } : undefined}
            data-tick-label={key}
          >
            {text}
          </span>
        ))}
      </div>
    ) : null}
  </div>
);

const PlanWindowFigure = ({
  w,
  now,
  hold
}: {
  w: PlanWindow;
  now: Date;
  hold: PlanHold | null;
}) => {
  const title = WINDOW_TITLE[w.kind];
  if (w.reset)
    return (
      <div className="grid content-start gap-1.5">
        <FigureHead
          title={title}
          value={NONE}
          label={`reset ${planWhen(w.resetsAt, now)}`}
        />
        <ThresholdGauge share={0} bad={false} projected={null} hold={hold} />
        <Rule>
          The window has reset. The next sample from an interactive session
          starts a new one.
        </Rule>
      </div>
    );
  const bad = w.verdict !== 'ok';
  const projection =
    w.verdict === 'bad'
      ? `Used up until ${planWhen(w.resetsAt, now)}`
      : w.verdict === 'warn' && w.runsOutAt
        ? `Runs out ~${planWhen(w.runsOutAt, now)}, before the ${planWhen(w.resetsAt, now)} reset`
        : `At this rate ${Math.round(w.projected)}% at reset`;
  return (
    <div className="grid content-start gap-1.5">
      <FigureHead
        title={title}
        value={`${Math.round(w.used)}%`}
        label={`resets ${planWhen(w.resetsAt, now)}`}
        bad={bad}
      />
      <ThresholdGauge
        share={w.used / 100}
        bad={bad}
        projected={projectionCounts(w) ? w.projected : null}
        hold={hold}
      />
      <Rule>
        {`${projection}. `}
        <span className={w.stale ? 'font-semibold text-warn-text' : undefined}>
          {`Sample ${ageText(w.ageMin)}.`}
        </span>
      </Rule>
    </div>
  );
};

const PlanWindows = ({ m, state, now }: BodyProps) => {
  if (!state.data.planUsage)
    return state.errors.has('planUsage') ? (
      <Nothing title="The plan_usage table couldn't load from Supabase." />
    ) : (
      <Loading label="Loading the plan samples…" />
    );
  const { five_hour, seven_day } = m.plan;
  if (!five_hour && !seven_day)
    return (
      <Nothing title="No plan sample yet">
        Run <code>cdwr agent statusline install</code> on the Mac, then use an
        interactive session.
      </Nothing>
    );
  return (
    <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
      {(['five_hour', 'seven_day'] as const).map((kind) => {
        const w = m.plan[kind];
        return w ? (
          <PlanWindowFigure key={kind} w={w} now={now} hold={m.planHold} />
        ) : (
          <PlanWindowMissing key={kind} kind={kind} hold={m.planHold} />
        );
      })}
    </div>
  );
};

/** A window the plan isn't reporting: the plan may leave one out of its samples for hours */
const PlanWindowMissing = ({
  kind,
  hold
}: {
  kind: PlanWindow['kind'];
  hold: PlanHold | null;
}) => (
  <div className="grid content-start gap-1.5" data-plan-window-missing={kind}>
    <FigureHead title={WINDOW_TITLE[kind]} value={NONE} label="no sample" />
    <ThresholdGauge share={0} bad={false} projected={null} hold={hold} />
    <Rule>
      No {WINDOW_LABEL[kind]} sample: the plan isn&apos;t reporting this window.
    </Rule>
  </div>
);

const PlanBurn = ({ m, state }: Pick<BodyProps, 'm' | 'state'>) => {
  if (!state.data.usageHours)
    return state.errors.has('usageHours') ? (
      <Nothing title="The usage_hours table couldn't load from Supabase." />
    ) : (
      <Loading label="Loading the hourly usage…" />
    );
  if (!state.data.usageHours.length)
    return (
      <Nothing title="No hourly usage yet">
        The hosts write the <code>usage_hours</code> table as their sessions
        run.
      </Nothing>
    );
  const { hourly } = m.burn;
  const { fiveHour, sevenDay, nucKnown } = m.usageKinds;
  const day = hourly.reduce((n, h) => n + h.cost, 0);
  const peak = Math.max(0, ...hourly.map((h) => h.cost));
  const max = Math.max(1, peak); // the chart's scale keeps a floor of 1
  return (
    <>
      <div className="grid content-start gap-1.5">
        <FigureHead
          title="Last 24 hours"
          value={usd(day, 2)}
          label={`per hour, peak ${usd(peak, 2)}`}
        />
        <Sparkline
          points={hourly.map((h) => ({ at: h.hour, value: h.cost }))}
          from={hourly[0].hour}
          to={hourly[hourly.length - 1].hour}
          max={max}
          limit={null}
          label="API-equivalent dollars per hour, last 24 hours"
        />
      </div>
      <Table label="Use by kind">
        <TableHeader>
          <TableRow>
            <TableHead>Kind</TableHead>
            <TableHead className="text-right">
              <span className="sm:hidden">5 h</span>
              <span className="max-sm:hidden">5-hour window</span>
            </TableHead>
            <TableHead className="max-sm:hidden">share</TableHead>
            <TableHead className="text-right">
              <span className="sm:hidden">7 d</span>
              <span className="max-sm:hidden">7 days</span>
            </TableHead>
            <TableHead className="max-sm:hidden">share</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...USAGE_KINDS, 'total' as const].map((k) => (
            <TableRow key={k} data-kind={k}>
              <TableCell className={cn(k === 'total' && 'font-semibold')}>
                {k}
                {k !== 'total' && KIND_NOTE[k] ? (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {KIND_NOTE[k]}
                  </span>
                ) : null}
              </TableCell>
              <UsageCells
                value={fiveHour[k]}
                total={fiveHour.total}
                kind={k}
                span="5-hour window"
              />
              <UsageCells
                value={sevenDay[k]}
                total={sevenDay.total}
                kind={k}
                span="7 days"
              />
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {nucKnown ? null : (
        <Rule>
          Implement and attended can&apos;t be told apart yet: no NUC host has
          reported.
        </Rule>
      )}
      <Rule>
        Background includes planning runs: telemetry can&apos;t tell them apart.
      </Rule>
    </>
  );
};

/** The kinds that need saying where they run */
const KIND_NOTE: Record<UsageKind, string | null> = {
  implement: 'NUC sessions',
  attended: 'Mac sessions',
  chat: null,
  background: null,
  other: null
};

/** A window's dollars and, but for the total, its share of the window's spend with a thin bar */
const UsageCells = ({
  value,
  total,
  kind,
  span
}: {
  value: number;
  total: number;
  kind: UsageKind | 'total';
  span: string;
}) => {
  const share = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <>
      <TableCell
        className={cn(
          'text-right tabular-nums',
          kind === 'total' && 'font-semibold'
        )}
      >
        {usd(value, 2)}
      </TableCell>
      <TableCell className="max-sm:hidden">
        {kind === 'total' ? null : (
          <div className="flex items-center gap-2">
            <Progress
              value={share * 100}
              aria-label={`${kind} share of ${span}`}
              className="h-1.5 w-24 *:bg-muted-foreground"
            />
            <span className="text-xs text-muted-foreground tabular-nums">
              {percent(share)}
            </span>
          </div>
        )}
      </TableCell>
    </>
  );
};

/** What the usage hold holds now, in words; a quiet line when it holds nothing */
const HOLD_GROUP = {
  background: {
    title: 'Background launches wait',
    goesOn: 'Implementing, planning and chat go on.'
  },
  work: { title: 'Work and background wait', goesOn: null },
  all: { title: 'All launches wait', goesOn: null }
} as const satisfies Record<
  NonNullable<Limits['hold']>['group'],
  { title: string; goesOn: string | null }
>;

const HoldBlock = ({ hold }: { hold: Limits['hold'] }) => {
  if (!hold)
    return (
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        data-plan-hold="none"
      >
        <i className="size-2 rounded-full bg-ok" aria-hidden="true" />
        Nothing held
      </p>
    );
  const { title, goesOn } = HOLD_GROUP[hold.group];
  // The gate's reason, a sentence such as "the plan hasn't reported its 5-hour window"
  const text = hold.text.charAt(0).toUpperCase() + hold.text.slice(1);
  return (
    <Alert
      role="status"
      className="border-warn/30 bg-warn/5"
      data-plan-hold={hold.group}
    >
      <TriangleAlert className="text-warn-text" />
      <AlertTitle className="font-semibold">{title}</AlertTitle>
      <AlertDescription className="text-xs">
        {goesOn ? `${text}. ${goesOn}` : `${text}.`}
      </AlertDescription>
    </Alert>
  );
};

/** The two thresholds: steppers with one Apply when the desk can send, else their values */
const HoldThresholds = ({
  m,
  actions
}: {
  m: Model;
  actions: HealthActions['hold'];
}) => {
  const c = m.controls;
  const reported = m.planHold;
  return (
    <Group title="Thresholds">
      {c ? (
        <HoldSteppers c={c} actions={actions} readOnly={reported === null} />
      ) : reported ? (
        <Facts
          rows={HOLD_FIELDS.map((f): [string, ReactNode] => [
            HOLD_LABEL[f],
            `${reported[f]}%`
          ])}
        />
      ) : null}
      {reported === null ? (
        <Rule>The host doesn&apos;t report its thresholds yet.</Rule>
      ) : reported.read ? null : (
        <Rule>Defaults: none set yet.</Rule>
      )}
      <Rule>
        Thresholds are projected use at the window&apos;s reset. Background
        holds suggestions, reviews, refinement, devlog and triage; work holds
        implementing, planning and chat. Either window used up holds everything.
      </Rule>
    </Group>
  );
};

const HoldSteppers = ({
  c,
  actions,
  readOnly
}: {
  c: NonNullable<Model['controls']>;
  actions: HealthActions['hold'];
  /** The host reports no thresholds, so there is nothing to change */
  readOnly: boolean;
}) => {
  const view = c.states['plan-hold'];
  const off = busy(view) || readOnly;
  const refusal = holdRefusal(c.hold.draft);
  // Unread defaults can be written as they are
  const same =
    c.hold.read &&
    HOLD_FIELDS.every((f) => c.hold.draft[f] === c.hold.current[f]);
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-6">
      {HOLD_FIELDS.map((f) => (
        <div key={f} className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">{HOLD_LABEL[f]}</span>
          <StepGroup
            control={`hold-${f}`}
            label={HOLD_LABEL[f]}
            range={HOLD_RANGE}
            draft={c.hold.draft[f]}
            disabled={off}
            fmt={(n) => `${n}%`}
            onStep={(delta) => actions.step(f, delta)}
          />
        </div>
      ))}
      <Button
        size="sm"
        className="ctl-apply max-sm:w-full"
        data-apply="plan-hold"
        disabled={off || same || refusal !== null}
        onClick={actions.apply}
      >
        Apply
      </Button>
      <ControlStatus view={view} />
      {refusal ? <Warning>{refusal}</Warning> : null}
    </div>
  );
};

export const PlanBody = ({
  m,
  state,
  now,
  actions
}: BodyProps & { actions: HealthActions['hold'] }) => (
  <>
    <HoldBlock hold={m.limits.hold} />
    <PlanWindows m={m} state={state} now={now} />
    <HoldThresholds m={m} actions={actions} />
    <PlanBurn m={m} state={state} />
    <Rule>
      Hourly figures are API-equivalent dollars across every Claude project on
      the hosts, a proxy for what the plan counts. The percentages come from
      Claude Code&apos;s status line on an interactive session, so they age
      while only the NUC runs.
    </Rule>
  </>
);
