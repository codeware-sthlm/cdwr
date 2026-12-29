import {
  type IndexParts,
  type RefineProposal,
  findingId
} from '@codeware/shared/util/agent-review';

import type { Issue } from '../../linear';
import type {
  ActivityPayload,
  DeployAppResultRow,
  DeployRunRow,
  DismissalRow,
  GithubEventRow,
  HostMetricRow,
  PlanUsageRow,
  RefinementPayload,
  RunsPayload,
  TicketIndexRow,
  UsageHourRow,
  UsagePayload
} from '../../supabase';
import { model } from '../model';
import { type DeskState, createState } from '../state';
import type {
  CardDetails,
  QueueGap,
  QueueGuard,
  QueueView,
  ReviewRecord,
  SentryReport,
  SessionState
} from '../types';

import { ACTIVITY_MAX } from './ticket';
import { type WaitRow, waitRows } from './waiting';

/** A review of two findings (COD-2 blocks, COD-3 is a note), an action, a stale ticket and a suggestion, run 30 minutes before NOW */
export const reviewRecord = (
  over: Partial<ReviewRecord> = {}
): ReviewRecord => ({
  id: 1,
  host: 'nuc',
  at: new Date(NOW.getTime() - 30 * 6e4).toISOString(),
  brief: 'Two PRs wait on you',
  actions: [
    {
      ticket: 'COD-1',
      action: 'Merge the PR',
      why: 'Checks passed',
      evidence: []
    }
  ],
  findings: [
    {
      id: 'stale-pr:COD-2:0a1b2c3d',
      ticket: 'COD-2',
      kind: 'stale PR',
      severity: 'blocks',
      evidence: ['no push in 9 days'],
      fix: 'Rebase it'
    },
    {
      id: 'thin-plan:COD-3:1b2c3d4e',
      ticket: 'COD-3',
      kind: 'thin plan',
      severity: 'note',
      evidence: [],
      fix: 'Add steps'
    }
  ],
  stale: [{ ticket: 'COD-4', why: 'Untouched for 30 days', evidence: [] }],
  suggestions: [{ ticket: 'COD-5', why: 'A quick win' }],
  own: {
    since: '2026-10-28T08:00:00',
    until: '2026-10-29T11:30:00',
    items: [
      {
        at: '2026-10-28T09:00:00',
        kind: 'merge',
        ticket: 'COD-6',
        pr: 61,
        title: 'Add the thing',
        target: null,
        result: 'merged',
        reason: null
      },
      {
        at: '2026-10-28T10:00:00',
        kind: 'deploy',
        ticket: null,
        pr: null,
        title: null,
        target: 'cms',
        result: 'success',
        reason: null
      },
      {
        at: '2026-10-29T08:00:00',
        kind: 'merge',
        ticket: 'COD-7',
        pr: 62,
        title: 'Fix the other thing',
        target: null,
        result: 'held',
        reason: 'a rename needs your look'
      }
    ]
  },
  cost: 0.42,
  model: 'sonnet',
  ...over
});

// Local-time dates, so the specs read the same in every time zone
export const NOW = new Date('2026-10-29T12:00:00');

export const issue = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: `Title of ${id}`,
  priority: { value: 3 },
  status: 'Todo',
  statusType: 'unstarted',
  labels: [],
  createdAt: '2026-10-01T08:00:00',
  updatedAt: '2026-10-01T08:00:00',
  url: `https://linear.app/codeware/issue/${id}`,
  completedAt: null,
  canceledAt: null,
  prReady: false,
  ...over
});

/** An open `sentry` ticket titled as the triage run writes it */
export const sentryIssue = (
  id: string,
  shortId: string,
  over: Partial<Issue> = {}
): Issue =>
  issue(id, {
    title: `${shortId}: page query fails`,
    labels: ['sentry'],
    ...over
  });

/** What the triage run wrote into a sentry ticket, as the page reads it */
export const sentryReport = (
  over: Partial<SentryReport> = {}
): SentryReport => ({
  verdict: 'bug',
  release: 'cdwr-cms@1.2.3',
  tenant: 'acme',
  url: 'https://codeware.sentry.io/issues/123/',
  ...over
});

export const view = (over: Partial<QueueView> = {}): QueueView => ({
  at: '2026-10-29T11:55:00',
  limit: { used: 2, max: 5 },
  session: { state: 'none' },
  sessions: [],
  next: [{ ticket: 'COD-1', reason: 'ready' }],
  held: { tickets: ['COD-9'], free: [{ action: 'review', ticket: 'COD-3' }] },
  parked: [{ ticket: 'COD-2', wait: 'ci', pr: 5 }],
  blocked: [],
  renovate: [],
  audit: [],
  requests: [],
  tree: [],
  table: {
    before: [{ ticket: 'COD-4', kind: 'plan' }],
    label: [{ ticket: 'COD-6', parent: 'COD-<1>', blockers: ['COD-2'] }],
    after: [
      { ticket: 'COD-3', kind: 'pr', pr: 7 },
      { ticket: 'COD-5', kind: 'handoffs', items: ['check it'] }
    ]
  },
  ...over
});

/** What a card's Details fold shows of a ticket: a started, high-priority ticket with a report and no neighbours */
export const cardDetails = (over: Partial<CardDetails> = {}): CardDetails => ({
  state: 'started',
  priority: 2,
  labels: ['agent:review'],
  description: 'The report says what is wrong and where to look first.',
  comment: null,
  parent: null,
  children: [],
  blockers: [],
  updatedAt: '2026-10-29T09:00:00Z',
  ...over
});

/**
 * The queue view with details: COD-3 (the review, with a PR) and COD-4 (the plan, with the agent's
 * newest comment), and three Not ready cards: COD-20 with a comment and a parent, COD-21 with blockers
 * and a long report, COD-22 on a view without details.
 */
export const detailsView = (): QueueView =>
  view({
    details: {
      'COD-3': cardDetails({
        labels: ['agent:review'],
        children: [{ ticket: 'COD-31', title: 'Follow-up', state: 'backlog' }]
      }),
      'COD-4': cardDetails({
        state: 'unstarted',
        labels: ['agent:planned', 'gate:question'],
        comment: {
          by: 'agent',
          at: '2026-10-29T10:00:00Z',
          text: 'Plan ready.\nWhich of the two?'
        }
      })
    },
    notReady: [
      {
        ticket: 'COD-20',
        title: 'Fix the thing',
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-20T00:00:00Z',
        parent: { ticket: 'COD-10', title: 'Epic' },
        blockers: [],
        why: null,
        asks: null,
        sentry: false,
        details: cardDetails({
          state: 'backlog',
          priority: 3,
          labels: [],
          comment: {
            by: 'person',
            at: '2026-10-28T08:00:00Z',
            text: 'Not before the release.'
          },
          parent: { ticket: 'COD-10', title: 'Epic', state: 'started' }
        })
      },
      {
        ticket: 'COD-21',
        title: 'Sentry: a crash',
        createdAt: '2026-10-02T00:00:00Z',
        updatedAt: '2026-10-21T00:00:00Z',
        parent: null,
        blockers: ['COD-2'],
        why: null,
        asks: null,
        sentry: true,
        details: cardDetails({
          state: 'backlog',
          priority: 0,
          labels: ['sentry'],
          description: 'A long report. '.repeat(40).trim(),
          blockers: [{ ticket: 'COD-2', state: 'started' }]
        })
      },
      {
        ticket: 'COD-22',
        title: 'No details yet',
        createdAt: '2026-10-03T00:00:00Z',
        updatedAt: '2026-10-22T00:00:00Z',
        parent: null,
        blockers: [],
        why: null,
        asks: null,
        sentry: false,
        details: null
      }
    ]
  });

/** An audit gap on a ticket, the fix in the audit's words */
export const gap = (
  ticket: string,
  kind: string,
  over: Partial<QueueGap> = {}
): QueueGap => ({
  id: `${kind}:${ticket}`,
  ticket,
  kind,
  what: `${ticket} is ${kind}`,
  fix: 'The scheduler clears it on its next run; if it stays, remove it',
  ...over
});

/** The queue view's guard: a kernel rule, a file hold, two areas, a small capability set and one held PR */
export const guardView = (over: Partial<QueueGuard> = {}): QueueGuard => ({
  at: '2026-10-29T11:55:00',
  holds: [
    {
      glob: 'tools/cdwr/agent-queue/guard.jq',
      reason: 'kernel: the guard',
      kernel: true
    },
    { glob: 'apps/cms/payload.config.ts', reason: 'the schema', kernel: false }
  ],
  areas: [
    { area: 'cms', globs: ['apps/cms/**', 'libs/app-cms/**'] },
    { area: 'desk', globs: ['apps/desk/**'] }
  ],
  config: { holds: [], areas: [] },
  configError: null,
  capabilities: {
    unreadable: [],
    allow: { '.claude/settings.json': ['Bash(git status)'] },
    deny: { '.claude/settings.json': ['Bash(git push *)'] },
    mode: { '.claude/settings.json': null },
    dockerfile: { 'apps/agent-host/Dockerfile': 'agent' },
    workflows: {
      '.github/workflows/ci.yml': {
        top: { contents: 'read' },
        jobs: { release: { contents: 'write' } },
        prt: false
      }
    }
  },
  held: [
    {
      ticket: 'COD-3',
      pr: 7,
      title: 'Add a thing',
      at: '2026-10-29T10:00:00',
      reason: 'widens the agent: allow +Bash(rm *)',
      widened: ['allow +Bash(rm *) in .claude/settings.json']
    },
    {
      ticket: 'COD-5',
      pr: 9,
      title: 'Another',
      at: '2026-10-29T11:00:00',
      reason: 'desk: the schema',
      widened: []
    }
  ],
  ...over
});

export const runs = (qv: QueueView | null): RunsPayload => ({
  last: { when: '2026-10-29 11:50', outcome: 'planned COD-1' },
  attended: null,
  suggested: { date: '2026-10-29', kind: 'nothing', text: 'nothing today' },
  devlog: { last: null, next: null },
  suggest: { next: null },
  job: {
    line: 'every 10 min',
    minutes: 10,
    live: false,
    host: 'launchd',
    rev: null,
    install: 'current',
    items: '',
    effort: null,
    chat: null,
    paused: false
  },
  qv,
  viewInvalid: false,
  view: null,
  viewIssues: [],
  at: new Date('2026-10-29T11:55:00').toISOString(),
  host: 'nuc',
  notify: undefined,
  others: [],
  watches: [],
  deploys: [],
  main: { image: null, desk: null, deskWeb: null },
  rows: [
    {
      when: '2026-10-29 11:50',
      outcome: 'failed',
      ticket: 'COD-1',
      detail: 'x',
      started: new Date('2026-10-29T11:50:00').toISOString(),
      finished: null
    }
  ]
});

export const usage: UsagePayload = {
  updated: '2026-10-29 11:00',
  windowDays: 30,
  total: 10,
  pricesDate: '2026-10-01',
  unpriced: [],
  models: [
    {
      model: 'opus',
      input: 1,
      output: 2,
      cacheRead: 3,
      cacheWrite: 4,
      cost: 5
    }
  ],
  days: [
    {
      day: '2026-10-28',
      planning: 1,
      orchestrating: 2,
      implementing: 3,
      chat: 0,
      total: 6
    }
  ],
  tickets: [
    {
      ticket: 'COD-30',
      planning: 1,
      orchestrating: 2,
      implementing: 3,
      chat: 0,
      total: 6,
      output: 1,
      cacheRead: 1
    }
  ]
};

export const activity: ActivityPayload = {
  updated: '2026-10-29 11:50',
  header: 'Updated 2026-10-29 11:50',
  dropped: '',
  rows: [
    {
      when: '2026-10-29 11:50',
      ticket: 'COD-30',
      actor: 'agent',
      change: 'moved <b>'
    }
  ]
};

export const hostSample = (
  ago: number,
  over: Partial<HostMetricRow> = {}
): HostMetricRow => ({
  id: 1,
  host: 'nuc',
  at: new Date(NOW.getTime() - ago * 6e4).toISOString(),
  cores: 4,
  load1: 1,
  load5: 1,
  load15: 1,
  mem_total: 8 * 2 ** 30,
  mem_available: 6 * 2 ** 30,
  swap_total: 2 * 2 ** 30,
  swap_free: 2 * 2 ** 30,
  disk_total: 100 * 2 ** 30,
  disk_free: 60 * 2 ** 30,
  cgroup_mem_current: null,
  cgroup_mem_max: null,
  exposed: [],
  boot_at: null,
  boot_reason: null,
  ...over
});

// A sample `ago` minutes before NOW of a window that resets `resetsIn` hours after NOW
export const planSample = (
  kind: PlanUsageRow['kind'],
  resetsIn: number,
  used: number,
  ago = 0
): PlanUsageRow => ({
  kind,
  resets_at: new Date(NOW.getTime() + resetsIn * 36e5).toISOString(),
  used_percentage: used,
  sampled_at: new Date(NOW.getTime() - ago * 6e4).toISOString(),
  host: 'mac'
});

// An hour row `ago` whole hours before the current hour
export const hourRow = (
  ago: number,
  cost: number,
  over: Partial<UsageHourRow> = {}
): UsageHourRow => ({
  hour: new Date(
    Math.floor(NOW.getTime() / 36e5) * 36e5 - ago * 36e5
  ).toISOString(),
  host: 'mac',
  model: 'opus',
  role: 'planning',
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  cost_usd: cost,
  updated_at: NOW.toISOString(),
  ...over
});

export const filled = (
  session: SessionState = { state: 'none' }
): DeskState => {
  const s = createState();
  s.data.buckets.set('unstarted', [
    issue('COD-1', { labels: ['agent:ready'] }),
    issue('COD-2', { labels: ['agent:review'] }),
    issue('COD-3', { labels: ['agent:review'] }),
    issue('COD-4', { labels: ['agent:needs-input'] })
  ]);
  s.data.closed = [
    issue('COD-30', {
      statusType: 'completed',
      status: 'Done',
      labels: ['agent:review'],
      completedAt: '2026-10-28T10:00:00'
    })
  ];
  s.data.ideas = [
    issue('COD-50'),
    issue('COD-51', {
      statusType: 'canceled',
      canceledAt: '2026-10-20T00:00:00'
    })
  ];
  s.data.runs = runs(view({ session }));
  s.data.usage = usage;
  s.data.activity = activity;
  s.data.hostMetrics = [hostSample(10), hostSample(0)];
  s.data.planUsage = [
    planSample('five_hour', 2, 30),
    planSample('seven_day', 100, 18)
  ];
  s.data.usageHours = [hourRow(0, 1.5), hourRow(2, 3, { role: 'other' })];
  s.ideaReasons.set('COD-51', 'not worth it');
  return s;
};

const minute = (i: number): string =>
  `2026-10-29 10:${String(i).padStart(2, '0')}`;

/** The filled desk with COD-3 held by every part: review, tree, PR, gap, session, plan, snooze, spend and history */
export const ticketDesk = (): DeskState => {
  const s = filled();
  s.data.runs = {
    ...runs(
      view({
        session: {
          state: 'alive',
          ticket: 'COD-3',
          id: 's1',
          detail: 'working'
        },
        held: { tickets: ['COD-3'], free: [] },
        audit: [
          {
            id: 'COD-3:stale',
            ticket: 'COD-3',
            kind: 'stale',
            what: 'PR is stale',
            fix: 'rebase it'
          }
        ],
        tree: [
          {
            ticket: 'COD-10',
            title: 'The root',
            state: 'started',
            label: null,
            pr: null,
            position: 1,
            waiting: false,
            blockers: [],
            gaps: [],
            children: [
              {
                ticket: 'COD-3',
                title: 'Title of COD-3',
                state: 'started',
                label: 'agent:review',
                pr: 7,
                position: 1,
                waiting: false,
                blockers: [],
                gaps: [{ kind: 'stale', candidate: false }],
                children: []
              },
              {
                ticket: 'COD-11',
                title: 'The sibling',
                state: 'unstarted',
                label: null,
                pr: null,
                position: null,
                waiting: false,
                blockers: [],
                gaps: [],
                children: []
              }
            ]
          }
        ]
      })
    ),
    watches: [
      {
        host: 'nuc',
        at: '2026-10-29T11:55:00Z',
        watch: {
          'COD-3': {
            pr: 7,
            state: 'open',
            unresolved: 1,
            threads: 1,
            conflicting: false,
            mergeable: 'MERGEABLE',
            ci: 'SUCCESS',
            copilot: 'reviewed'
          }
        }
      }
    ]
  };
  s.data.sessions = [
    {
      id: 's1',
      host: 'nuc',
      kind: 'implement',
      last_seen: '2026-10-29T11:58:00Z',
      state: 'alive',
      detail: null,
      ticket: null,
      started_at: null
    }
  ];
  s.details.set('COD-3', {
    steps: 4,
    done: 2,
    next: 'Step 3',
    idea: null,
    sentry: null,
    blockedBy: [],
    pr: 7,
    prAt: null
  });
  s.data.snoozes = [
    {
      ticket: 'COD-3',
      kind: 'review',
      event_at: null,
      at: '2026-10-29T11:00:00Z',
      actor: 'desk'
    }
  ];
  s.data.usage = {
    ...usage,
    tickets: [
      {
        ticket: 'COD-3',
        planning: 1,
        orchestrating: 2,
        implementing: 3,
        chat: 0,
        total: 6,
        output: 1,
        cacheRead: 1
      }
    ]
  };
  s.data.activity = {
    updated: '2026-10-29 11:50',
    header: '',
    dropped: '',
    rows: [
      ...Array.from({ length: ACTIVITY_MAX + 2 }, (_, i) => ({
        when: minute(i),
        ticket: 'COD-3',
        actor: 'agent',
        change: `change ${i}`
      })).reverse(),
      { when: minute(30), ticket: 'COD-4', actor: 'agent', change: 'other' }
    ]
  };
  s.data.githubEvents = [
    {
      subject: 'pr-7',
      pr: 7,
      action: 'check_suite:completed:success',
      updated_at: '2026-10-29T10:05:00'
    },
    {
      subject: 'pr-8',
      pr: 8,
      action: 'pull_request:opened',
      updated_at: '2026-10-29T10:50:00'
    }
  ];
  return s;
};

/** A connection state, live or not */
export const connection = (live: boolean): DeskState['data']['connection'] => ({
  live,
  retries: 0,
  upSince: NOW.getTime() - 6e4,
  downSince: null,
  status: null,
  nextAt: null,
  lastIssue: null
});

/** The time `ago` minutes before NOW, in ms */
export const at = (ago: number): number => NOW.getTime() - ago * 6e4;

/** A state whose channel is down; `over` adjusts the connection */
export const down = (
  s: DeskState,
  over: Partial<DeskState['data']['connection']> = {}
): DeskState => {
  s.data.connection = {
    ...s.data.connection,
    live: false,
    retries: 2,
    downSince: at(2.7),
    status: 'CHANNEL_ERROR',
    nextAt: NOW.getTime() + 16000,
    ...over
  };
  return s;
};

/** A state whose channel came up a minute ago */
export const live = (s: DeskState): DeskState => {
  s.data.connection = { ...s.data.connection, live: true, upSince: at(1) };
  return s;
};

export const OLD = 'abc1234' + '0'.repeat(33);
export const NEW = 'def5678' + '0'.repeat(33);

/** A filled state whose runs report `main`, with the job on the container or not */
export const behind = (
  main: RunsPayload['main'],
  container: boolean
): DeskState => {
  const state = filled();
  const base = runs(view());
  state.data.runs = {
    ...base,
    main,
    job: base.job && {
      ...base.job,
      ...(container ? { host: 'container', rev: 'sha-abc1234' } : {})
    }
  };
  return state;
};

/** Every utility of a shared class string, such as `CARD`, is on the element */
export const carries = (el: Element | null, classes: string): boolean =>
  classes
    .trim()
    .split(/\s+/)
    .every((c) => el?.classList.contains(c) ?? false);

/** A GitHub event row `ago` minutes before `now`; a PR's subject is `pr/<n>`, main's is `ref/main` */
export const githubEvent = (
  subject: string,
  action: string,
  ago: number,
  now: Date = NOW
): GithubEventRow => ({
  subject,
  pr: subject.startsWith('pr/') ? Number(subject.slice(3)) : null,
  action,
  updated_at: new Date(now.getTime() - ago * 6e4).toISOString()
});

/** A `fly-deployment.yml` run of main's push, `ago` minutes since its last update; override what a case changes */
export const deployRun = (
  ago: number,
  over: Partial<DeployRunRow> = {},
  now: Date = NOW
): DeployRunRow => ({
  run_id: 9001,
  run_attempt: 1,
  status: 'in_progress',
  conclusion: null,
  sha: '0123456789abcdef0123456789abcdef01234567',
  branch: 'main',
  event: 'push',
  started_at: null,
  updated_at: new Date(now.getTime() - ago * 6e4).toISOString(),
  ...over
});

/** A per-app deploy result of run 9001, attempt 1, deployed; override what a case changes */
export const deployAppResult = (
  over: Partial<DeployAppResultRow> = {}
): DeployAppResultRow => ({
  run_id: 9001,
  run_attempt: 1,
  name: 'cdwr-cms',
  app: 'cdwr-cms',
  tenant: null,
  project: 'cms',
  outcome: 'deployed',
  failure_class: null,
  error_line: null,
  still_serving: null,
  checked_at: '2026-12-26T09:47:00.000Z',
  created_at: '2026-12-26T09:47:00.000Z',
  ...over
});

/** Run 51864122801: cdwr-cms-ks-vininfo failed on a transient stream error and still serves; six apps deployed */
export const RUN_51864122801: DeployAppResultRow[] = [
  'cdwr-cms',
  'cdwr-cms-cdwr-io',
  'cdwr-cms-ks-vininfo',
  'cdwr-headless-showcase-blog',
  'cdwr-headless-showcase-salon',
  'cdwr-headless-showcase-samfalligheten',
  'cdwr-headless-showcase-tours'
].map((app) =>
  deployAppResult(
    app === 'cdwr-cms-ks-vininfo'
      ? {
          run_id: 51864122801,
          name: app,
          app,
          outcome: 'failed',
          failure_class: 'transient',
          error_line:
            'stream error: stream ID 3; INTERNAL_ERROR; received from peer',
          still_serving: true
        }
      : { run_id: 51864122801, name: app, app }
  )
);

/** The wait rows of a state, as the app works them out once a render */
export const waitsOf = (s: DeskState, now: Date = NOW): WaitRow[] => {
  const m = model(s, now);
  return m.runs ? waitRows(m, s.details, now) : [];
};

/** A title of about 110 characters, so a row truncates it in any list narrower than the title */
export const longRefineTitle = (ticket: string): string =>
  `${ticket}: the refinement table must keep this long title to one line whatever the width of its list is`;

/** Every part of a score for a ticket at High priority blocking two, medium in size and valid, unless `over` says otherwise */
export const indexParts = (over: Partial<IndexParts> = {}): IndexParts => ({
  priority: { points: 22, evidence: ['Linear priority High'] },
  blocks: { points: 14, evidence: ['blocks 2 open tickets'] },
  impact: {
    points: 10,
    sentry: true,
    tenantFacing: false,
    evidence: ['a production Sentry issue names it']
  },
  project: { points: 15, evidence: ['in a started project'] },
  size: { points: 8, value: 'medium', evidence: ['one lib and its tests'] },
  validity: {
    multiplier: 1,
    value: 'valid',
    evidence: ['the code it names is still there']
  },
  ...over
});

/** A ticket_index row with a long title, read in depth by run 1 */
export const indexRow = (
  ticket: string,
  score: number,
  over: Partial<TicketIndexRow> = {}
): TicketIndexRow => ({
  ticket,
  title: longRefineTitle(ticket),
  score,
  previous_score: score,
  parts: indexParts(),
  judged: true,
  refined_at: '2026-12-21T06:00:00+00:00',
  updated_at: '2026-12-21T06:00:00+00:00',
  refinement: 1,
  ...over
});

/** A proposal on `ticket`, a duplicate of COD-99 unless `over` says otherwise; its id comes from kind, ticket and `key` */
export const refineProposal = (
  ticket: string,
  key: string,
  over: Partial<RefineProposal> = {}
): RefineProposal => ({
  id: findingId(over.kind ?? 'duplicate', ticket, key),
  ticket,
  kind: 'duplicate',
  key,
  evidence: [`${key} describes the same change`, 'both name the same files'],
  action: 'merge',
  target: 'COD-99',
  summary: `Merge ${ticket} into COD-99, which already covers it.`,
  ...over
});

/** The proposals of the fixture run: two open on COD-1, one accepted on COD-3, one dismissed on COD-4 */
export const REFINE_OPEN = [
  refineProposal('COD-1', 'twin'),
  refineProposal('COD-1', 'old', {
    id: findingId('superseded', 'COD-1', 'old'),
    kind: 'superseded',
    action: 'cancel',
    target: undefined,
    summary: 'Cancel it: COD-70 replaced the approach.'
  })
];
export const REFINE_ACCEPTED = refineProposal('COD-3', 'twin');
export const REFINE_DISMISSED = refineProposal('COD-4', 'twin');
/** Two cancels on COD-2 that refine_pass decided on: one applied in Linear, one refused */
export const REFINE_APPLIED = refineProposal('COD-2', 'gone', {
  id: findingId('superseded', 'COD-2', 'gone'),
  kind: 'superseded',
  action: 'cancel',
  target: undefined,
  summary: 'Cancel it: COD-71 shipped the change.'
});
export const REFINE_REFUSED = refineProposal('COD-2', 'stale', {
  id: findingId('superseded', 'COD-2', 'stale'),
  kind: 'superseded',
  action: 'cancel',
  target: undefined,
  summary: 'Cancel it: COD-72 replaced the approach.'
});

/** The weekly refinement: five tickets by score, up, the same, new, down and unjudged with no project, and a run of 6 proposals */
export const refinement = (): RefinementPayload => ({
  latest: {
    id: 1,
    host: 'nuc',
    at: '2026-12-21T06:00:00+00:00',
    proposals: [
      ...REFINE_OPEN,
      REFINE_ACCEPTED,
      REFINE_DISMISSED,
      REFINE_APPLIED,
      REFINE_REFUSED
    ],
    read: ['COD-1', 'COD-2', 'COD-3', 'COD-4'],
    tickets: 5,
    cost: 1.2,
    model: 'opus'
  },
  index: [
    indexRow('COD-1', 80, { previous_score: 70 }),
    indexRow('COD-2', 65),
    indexRow('COD-3', 50, { previous_score: null }),
    indexRow('COD-4', 40, {
      previous_score: 55,
      parts: indexParts({
        project: { points: 5, evidence: ['in an open project'] },
        validity: {
          multiplier: 0.7,
          value: 'unsure',
          evidence: ['the file it names moved']
        }
      })
    }),
    indexRow('COD-5', 20, {
      judged: false,
      refined_at: null,
      parts: indexParts({ project: { points: 0, evidence: ['no project'] } })
    })
  ],
  accepts: [
    {
      finding_id: REFINE_ACCEPTED.id,
      at: '2026-12-21T09:00:00+00:00',
      actor: 'desk',
      // An accept from before the apply columns: no action, no state
      action: null,
      target: null,
      state: null,
      note: null,
      drafted_at: null,
      claimed_at: null
    },
    {
      finding_id: REFINE_APPLIED.id,
      at: '2026-12-21T09:10:00+00:00',
      actor: 'desk',
      action: 'cancel',
      target: null,
      state: 'applied',
      note: null,
      drafted_at: null,
      claimed_at: null
    },
    {
      finding_id: REFINE_REFUSED.id,
      at: '2026-12-21T09:20:00+00:00',
      actor: 'desk',
      action: 'cancel',
      target: null,
      state: 'refused',
      note: 'COD-72 is already canceled',
      drafted_at: null,
      claimed_at: null
    }
  ]
});

/** The dismissal of the fixture run's dismissed proposal */
export const refineDismissals = (): DismissalRow[] => [
  {
    finding_id: REFINE_DISMISSED.id,
    at: '2026-12-21T10:00:00+00:00',
    actor: 'desk',
    note: null
  }
];
