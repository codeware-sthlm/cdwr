import { createClient } from '@supabase/supabase-js';

import {
  DISMISS_DAYS,
  HOST_SPACING_SAMPLES,
  QUEUE_WRITER_MIN
} from './desk/constants';
import { DAY_MS } from './desk/format';
import { sampleMinutes, silentAfter } from './desk/live';
import {
  parseAttended,
  parseDevlogLast,
  parseDevlogNext,
  parseJob,
  parseNotify,
  parseReviewRow,
  parseSuggestNext,
  parseSuggested,
  queueViewIssues,
  validateQueueView
} from './desk/parsers';
import type {
  Attended,
  DevlogLast,
  DevlogNext,
  Job,
  NotifyDial,
  QueueView,
  ReviewRecord,
  SuggestNext,
  Suggested,
  ViewIssue
} from './desk/types';
import type { Database } from './supabase.types';

type Tables = Database['public']['Tables'];
export type QueueStateRow = Tables['queue_state']['Row'];
export type RunRow = Tables['runs']['Row'];
export type UsageRow = Tables['usage']['Row'];
export type ActivityRow = Tables['activity']['Row'];
export type IssueEventRow = Tables['issue_events']['Row'];
export type HostMetricRow = Tables['host_metrics']['Row'];
export type BuildRow = Tables['builds']['Row'];
export type DeployAppResultRow = Tables['deploy_app_results']['Row'];
export type DeployRunRow = Tables['deploy_runs']['Row'];
export type PlanUsageRow = Tables['plan_usage']['Row'];
export type UsageHourRow = Tables['usage_hours']['Row'];
export type GithubEventRow = Tables['github_events']['Row'];
export type SessionRow = Tables['sessions']['Row'];
export type DeskCommandRow = Tables['desk_commands']['Row'];
export type SnoozeRow = Tables['snoozes']['Row'];
export type DismissalRow = Tables['review_dismissals']['Row'];
export type DeckLaterRow = Tables['deck_later']['Row'];
export type DismissPileRow = Tables['dismiss_pile']['Row'];

/** The Not ready deck's own rows: the tickets put off, and the pile waiting for a dismiss batch */
export type DeckPayload = {
  later: DeckLaterRow[];
  pile: DismissPileRow[];
};
export type GapDismissalRow = Tables['gap_dismissals']['Row'];
export type DeskMarkRow = Tables['desk_marks']['Row'];
export type ChatThreadRow = Tables['chat_threads']['Row'];
export type NoticeRow = Tables['notices']['Row'];
export type GuardHoldRow = Tables['guard_holds']['Row'];
export type GuardAreaRow = Tables['guard_areas']['Row'];
export type FlowSegmentRow =
  Database['public']['Views']['flow_segments']['Row'];
export type FlowWaitRow = Database['public']['Views']['flow_waits']['Row'];
export type GuardRecordRow = Database['public']['Views']['guard_record']['Row'];
export type GuardSuggestionRow = Tables['guard_suggestions']['Row'];
export type SuggestionCardRow = Tables['suggestion_cards']['Row'];
export type RefinementRow = Tables['refinements']['Row'];
export type TicketIndexRow = Tables['ticket_index']['Row'];
/** An accept without its draft and his correction, which hold ticket text and the anon role may not read */
export type RefinementAcceptRow = Omit<
  Tables['refinement_accepts']['Row'],
  'draft' | 'correction'
>;

/** The weekly refinement: its newest run, the score index of every open ticket and the proposals accepted so far */
export type RefinementPayload = {
  /** The newest run; null before the first */
  latest: RefinementRow | null;
  /** By score, highest first */
  index: TicketIndexRow[];
  accepts: RefinementAcceptRow[];
};

/** The bucket `cdwr agent shots` uploads the card images to */
export const SHOTS_BUCKET = 'suggestion-shots';

/** The suggestion reel's cards, newest day first, and the public URL of the bucket their images sit in */
export type SuggestionCardsPayload = {
  rows: SuggestionCardRow[];
  /** The bucket's public URL, without a trailing slash */
  bucket: string;
};

/**
 * The guard's live rows: the holds the desk added, the levels it set per area, each area's 30-day
 * record and the level changes the agent suggested
 */
export type GuardConfig = {
  holds: GuardHoldRow[];
  areas: GuardAreaRow[];
  record: GuardRecordRow[];
  suggestions: GuardSuggestionRow[];
};
export type TenantStateRow = Tables['tenant_state']['Row'];

/** The NUC's platform rows, one per tenant plus `_shared`, and the commit of main's newest fly-deployment.yml build; null when none is recorded */
export type TenantsPayload = {
  rows: TenantStateRow[];
  main: string | null;
};

/** Full commits of main's newest successful builds; null when none is recorded */
/** Main's newest build of the NUC image, the Mac desk (desk.yml) and the web desk (desk-image.yml) */
export type MainBuilds = {
  image: string | null;
  desk: string | null;
  deskWeb: string | null;
};

/** `denied` is Postgres refusing the role a read, `unauthorized` the key itself being rejected */
export type SupabaseErrorCode =
  'unauthorized' | 'denied' | 'network' | 'bad_response';

export class SupabaseError extends Error {
  readonly code: SupabaseErrorCode;

  constructor(code: SupabaseErrorCode, message: string) {
    super(message);
    this.name = 'SupabaseError';
    this.code = code;
  }
}

/** What the Realtime channel reports once it has been asked to join */
export type ChannelStatus =
  'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

/** How far back the runs and usage are read */
export const WINDOW_DAYS = 30;
/** The newest runs read within the window */
export const RUNS_LIMIT = 500;
/** How far back the hourly usage is read */
export const USAGE_HOURS_DAYS = 8;
const ACTIVITY_LIMIT = 300;
export const GITHUB_EVENTS_LIMIT = 200;
export const DEPLOY_RUNS_LIMIT = 20;
const DEBOUNCE_MS = 500;
const PAGE_SIZE = 1000;
/** The newest applied abandons read past the 24 h window */
const ABANDONS_LIMIT = 20;
export const CHAT_THREADS_LIMIT = 100;
const MAX_PAGES = 20;
type Role = 'planning' | 'orchestrating' | 'implementing' | 'chat';

export type RunsPayload = {
  last: { when: string; outcome: string } | null;
  attended: Attended | null;
  suggested: Suggested | null;
  devlog: { last: DevlogLast | null; next: DevlogNext | null };
  suggest: { next: SuggestNext | null };
  job: Job | null;
  qv: QueueView | null;
  /** The row carries a view that does not parse; `qv` is then null, or the last good one the page kept */
  viewInvalid: boolean;
  /** The row's view as stored, whether or not it parses */
  view: unknown;
  /** The paths that fail to parse; empty unless `viewInvalid` */
  viewIssues: ViewIssue[];
  /** When the picked queue_state row was written, ISO */
  at: string;
  /** The host that wrote the picked row */
  host: string;
  /** The picked host's notification dial; undefined when it reports none */
  notify?: NotifyDial;
  /** The other hosts that wrote a row within QUEUE_WRITER_MIN */
  others: { host: string; at: string; paused: boolean }[];
  /** The watch.json of every host that wrote a row within QUEUE_WRITER_MIN, as stored; the model parses it */
  watches: { host: string; at: string; watch: unknown }[];
  /** The deploy.json of every such host, as stored; the model parses it */
  deploys: { host: string; at: string; deploy: unknown }[];
  main: MainBuilds;
  rows: {
    when: string;
    outcome: string;
    ticket: string;
    detail: string;
    /** ISO; `finished` is null while the run is open */
    started: string;
    finished: string | null;
  }[];
};

type RoleCosts = Record<Role, number>;

export type UsagePayload = {
  updated: string;
  windowDays: number;
  total: number;
  pricesDate: string;
  unpriced: string[];
  models: {
    model: string;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
  }[];
  days: ({ day: string } & RoleCosts & { total: number })[];
  tickets: ({ ticket: string } & RoleCosts & {
      total: number;
      output: number;
      cacheRead: number;
    })[];
};

export type ActivityPayload = {
  updated: string;
  header: string;
  dropped: string;
  rows: { when: string; ticket: string; actor: string; change: string }[];
};

export type QueuePayloads = {
  runs: RunsPayload | null;
  usage: UsagePayload;
  activity: ActivityPayload | null;
};

export type Payloads = QueuePayloads & {
  /** The last 24 hours of the queue host's samples, oldest first */
  hostMetrics: HostMetricRow[];
  /** The plan samples of the last 8 days, whichever host wrote them */
  planUsage: PlanUsageRow[];
  /** The hourly usage rows of the last 8 days, every host and model */
  usageHours: UsageHourRow[];
  /** The newest 200 GitHub events, newest first */
  githubEvents: GithubEventRow[];
  /** Null when the table does not exist (yet) */
  deployRuns: DeployRunRow[] | null;
  /** The newest per-app deploy results, newest run first; null when the table does not exist (yet) */
  deployAppResults: DeployAppResultRow[] | null;
  /** The sessions seen in the last 24 hours, newest first */
  sessions: SessionRow[];
  /** The desk commands of the last 24 hours, oldest first */
  deskCommands: DeskCommandRow[];
  /** Every snoozed ticket, by ticket */
  snoozes: SnoozeRow[];
  /** The newest review; null when there is none or its row does not parse */
  reviews: ReviewRecord | null;
  /** Every dismissed finding, by finding id */
  dismissals: DismissalRow[];
  /** Every dismissed gap, by gap id, newest first */
  gapDismissals: GapDismissalRow[];
  /** The desk's marks, by key; the Activity mark today */
  deskMarks: DeskMarkRow[];
  /** The newest chat threads, newest message first; empty before the migration is applied */
  chatThreads: ChatThreadRow[];
  /** The newest 200 notices, newest first */
  notices: NoticeRow[];
  /** The desk's guard holds and area levels; empty before the migration is applied */
  guard: GuardConfig;
  /** The platform state per tenant; empty before the NUC's first write */
  tenants: TenantsPayload;
  /** What the Flow tab reads: the stays and waits of the last 35 days and the sessions of the last 7 */
  flow: FlowPayload;
  /** The suggestion reel's cards; empty before the migration is applied */
  suggestionCards: SuggestionCardsPayload;
  /** The weekly refinement; empty before the migration is applied */
  refinement: RefinementPayload;
  /** The Not ready deck's later and pile rows; empty before the migration is applied */
  deck: DeckPayload;
};

/** The Flow tab's reads; every list is empty before the flow views are applied */
export type FlowPayload = {
  segments: FlowSegmentRow[];
  waits: FlowWaitRow[];
  sessions: SessionRow[];
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD` in local time */
export const localDay = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** `YYYY-MM-DD HH:MM` in local time, the shape the page parses with `Date.parse(when.replace(' ', 'T'))` */
export const localStamp = (iso: string | Date): string => {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return `${localDay(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const cents = (n: number): number => Math.round(n * 100) / 100;

const byTimeDesc = (a: string, b: string): number =>
  Date.parse(b) - Date.parse(a);

const newest = (rows: QueueStateRow[]): QueueStateRow | undefined =>
  [...rows].sort((a, b) => byTimeDesc(a.at, b.at))[0];

/** A paused tick ends its last_run line in `· paused` and its job line carries a `· paused` segment */
export const isPausedRow = (
  row: Pick<QueueStateRow, 'last_run' | 'job'>
): boolean =>
  (row.last_run ?? '')
    .split('·')
    .map((s) => s.trim())
    .slice(1, 2)
    .includes('paused') || parseJob(row.job)?.paused === true;

const publishing = (row: QueueStateRow, now: Date): boolean =>
  now.getTime() - Date.parse(row.at) <= QUEUE_WRITER_MIN * 6e4;

/** Whether a host's host_metrics samples went silent; a host without samples is not known to be */
export type SilentHost = (host: string) => boolean;

/**
 * The scheduler's row. Of the rows written within QUEUE_WRITER_MIN by a host not silent: the newest
 * container row, paused or not; else the newest of any kind (a launchd-only setup). Else the newest of all
 */
export const pickQueueState = (
  rows: QueueStateRow[],
  now: Date,
  silent: SilentHost = () => false
): QueueStateRow | undefined => {
  const fresh = rows.filter((r) => publishing(r, now) && !silent(r.host));
  return (
    newest(fresh.filter((r) => parseJob(r.job)?.host === 'container')) ??
    newest(fresh) ??
    newest(rows)
  );
};

/** Silent past HOST_STALE_SAMPLES of its observed interval, as the NUC tile reads it */
export const silentHosts =
  (
    samples: readonly Pick<HostMetricRow, 'host' | 'at'>[],
    now: Date
  ): SilentHost =>
  (host) => {
    const own = samples.filter((s) => s.host === host);
    if (!own.length) return false;
    const last = Math.max(...own.map((s) => Date.parse(s.at)));
    return (now.getTime() - last) / 6e4 > silentAfter(sampleMinutes(own));
  };

// The text's clock time is the scheduler host's local time; the row's `at` carries the zone
const LAST_RUN = /^\d{4}-\d\d-\d\d \d\d:\d\d\s*·\s*(.+)$/;

export const toMain = (rows: BuildRow[]): MainBuilds => ({
  image: rows.find((r) => r.workflow === 'agent-host-image.yml')?.sha ?? null,
  desk: rows.find((r) => r.workflow === 'desk.yml')?.sha ?? null,
  deskWeb: rows.find((r) => r.workflow === 'desk-image.yml')?.sha ?? null
});

export const toRuns = (
  queueStates: QueueStateRow[],
  runRows: RunRow[],
  buildRows: BuildRow[] = [],
  now: Date = new Date(),
  silent?: SilentHost
): RunsPayload | null => {
  const state = pickQueueState(queueStates, now, silent);
  if (!state) return null;
  const lastMatch = state.last_run?.match(LAST_RUN);
  const qv = validateQueueView(state.view);
  const viewInvalid = qv === null && state.view !== null;
  return {
    last: lastMatch
      ? { when: localStamp(state.at), outcome: lastMatch[1].trim() }
      : null,
    attended: state.attended
      ? parseAttended(`Attended: ${state.attended}`)
      : null,
    suggested: state.suggested
      ? parseSuggested(`Suggested: ${state.suggested}`)
      : null,
    devlog: {
      last: parseDevlogLast(state.devlog),
      next: parseDevlogNext(state.devlog_next)
    },
    suggest: { next: parseSuggestNext(state.suggest_next) },
    // run.sh's job_line already starts with `Job: `; the other two lines are stored bare
    job: state.job ? parseJob(state.job) : null,
    qv,
    viewInvalid,
    view: state.view,
    viewIssues: viewInvalid ? queueViewIssues(state.view) : [],
    at: state.at,
    host: state.host,
    notify: parseNotify(state.notify),
    others: queueStates
      .filter((r) => r !== state && publishing(r, now))
      .sort((a, b) => byTimeDesc(a.at, b.at))
      .map((r) => ({ host: r.host, at: r.at, paused: isPausedRow(r) })),
    watches: queueStates
      .filter((r) => r.watch !== null && publishing(r, now))
      .map((r) => ({ host: r.host, at: r.at, watch: r.watch })),
    deploys: queueStates
      .filter((r) => (r.deploy ?? null) !== null && publishing(r, now))
      .map((r) => ({ host: r.host, at: r.at, deploy: r.deploy })),
    main: toMain(buildRows),
    // Idle adds no row
    rows: runRows
      .filter((r) => r.outcome !== 'idle')
      .sort((a, b) => byTimeDesc(a.started_at, b.started_at))
      .map((r) => ({
        when: localStamp(r.started_at),
        outcome: r.outcome,
        ticket: r.ticket ?? '',
        detail: r.detail ?? '',
        started: r.started_at,
        finished: r.finished_at ?? null
      }))
  };
};

const noCosts = (): RoleCosts => ({
  planning: 0,
  orchestrating: 0,
  implementing: 0,
  chat: 0
});

const rolledUp = <T extends { total: number } & RoleCosts>(row: T): T => ({
  ...row,
  planning: cents(row.planning),
  orchestrating: cents(row.orchestrating),
  implementing: cents(row.implementing),
  chat: cents(row.chat),
  total: cents(row.total)
});

export const toUsage = (usageRows: UsageRow[], now: Date): UsagePayload => {
  const since = localDay(new Date(now.getTime() - WINDOW_DAYS * DAY_MS));
  const rows = usageRows.filter((r) => r.day >= since);

  const models = new Map<string, UsagePayload['models'][number]>();
  const days = new Map<string, UsagePayload['days'][number]>();
  const tickets = new Map<string, UsagePayload['tickets'][number]>();

  for (const r of rows) {
    // `input_tokens` already includes the cache reads and writes, and the page adds all four
    const input = r.input_tokens - r.cache_read_tokens - r.cache_write_tokens;

    const model = models.get(r.model) ?? {
      model: r.model,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0
    };
    model.input += input;
    model.output += r.output_tokens;
    model.cacheRead += r.cache_read_tokens;
    model.cacheWrite += r.cache_write_tokens;
    model.cost += r.cost_usd;
    models.set(r.model, model);

    const day = days.get(r.day) ?? { day: r.day, ...noCosts(), total: 0 };
    day[r.role] += r.cost_usd;
    day.total += r.cost_usd;
    days.set(r.day, day);

    const key = r.ticket ?? 'unattributed';
    const ticket = tickets.get(key) ?? {
      ticket: key,
      ...noCosts(),
      total: 0,
      output: 0,
      cacheRead: 0
    };
    ticket[r.role] += r.cost_usd;
    ticket.total += r.cost_usd;
    ticket.output += r.output_tokens;
    ticket.cacheRead += r.cache_read_tokens;
    tickets.set(key, ticket);
  }

  return {
    updated: localStamp(now),
    windowDays: WINDOW_DAYS,
    total: cents(rows.reduce((sum, r) => sum + r.cost_usd, 0)),
    pricesDate: '',
    unpriced: [],
    models: [...models.values()]
      .map((m) => ({ ...m, cost: cents(m.cost) }))
      .sort((a, b) => b.cost - a.cost || a.model.localeCompare(b.model)),
    days: [...days.values()]
      .map(rolledUp)
      .sort((a, b) => a.day.localeCompare(b.day)),
    // Most expensive first; unattributed last whatever it cost
    tickets: [...tickets.values()]
      .map(rolledUp)
      .sort(
        (a, b) =>
          Number(a.ticket === 'unattributed') -
            Number(b.ticket === 'unattributed') || b.total - a.total
      )
  };
};

export const toActivity = (
  activityRows: ActivityRow[],
  updatedAt: string | null
): ActivityPayload | null => {
  if (!updatedAt) return null;
  const updated = localStamp(updatedAt);
  return {
    updated,
    header: updated,
    dropped: '',
    rows: [...activityRows]
      .sort((a, b) => byTimeDesc(a.at, b.at))
      .map((r) => ({
        when: localStamp(r.at),
        ticket: r.ticket ?? '',
        actor: r.actor,
        change: r.change
      }))
  };
};

/**
 * Reads every row through pages of `PAGE_SIZE`, since PostgREST caps a reply
 * and truncates silently. Fails rather than return partial data.
 */
export const readAllPages = async <T>(
  fetchPage: (from: number, to: number) => PromiseLike<T[]>,
  table = 'usage'
): Promise<T[]> => {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const chunk = await fetchPage(from, from + PAGE_SIZE - 1);
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) return rows;
  }
  throw new SupabaseError(
    'bad_response',
    `The ${table} read needs more than ${MAX_PAGES} pages`
  );
};

/** The row of a Realtime payload, or undefined when it is not an issue event. */
export const toIssueEvent = (row: unknown): IssueEventRow | undefined => {
  if (typeof row !== 'object' || row === null) return undefined;
  if (!('issue_id' in row) || typeof row.issue_id !== 'string')
    return undefined;
  return {
    issue_id: row.issue_id,
    identifier:
      'identifier' in row && typeof row.identifier === 'string'
        ? row.identifier
        : null,
    action: 'action' in row && typeof row.action === 'string' ? row.action : '',
    updated_at:
      'updated_at' in row && typeof row.updated_at === 'string'
        ? row.updated_at
        : ''
  };
};

/** The row of a Realtime payload, or undefined when it is not a GitHub event; the time orders the PRs, so it must parse */
export const toGithubEvent = (row: unknown): GithubEventRow | undefined => {
  if (typeof row !== 'object' || row === null) return undefined;
  if (!('subject' in row) || typeof row.subject !== 'string') return undefined;
  if (
    !('updated_at' in row) ||
    typeof row.updated_at !== 'string' ||
    Number.isNaN(Date.parse(row.updated_at))
  )
    return undefined;
  return {
    subject: row.subject,
    pr: 'pr' in row && typeof row.pr === 'number' ? row.pr : null,
    action: 'action' in row && typeof row.action === 'string' ? row.action : '',
    updated_at: row.updated_at
  };
};

export type SupabaseConfig = { url: string; anonKey: string };

type Failure = { message: string; code?: string; status: number };

/** PostgREST's "table not in the schema cache", and Postgres's "undefined table" */
const MISSING_TABLE = ['PGRST205', '42P01'];

/** How far back the Flow tab reads stays and waits, for its week-by-week bars and the four-week median */
const FLOW_DAYS = 35;
/** How far back it reads sessions, for the timeline's lanes */
const FLOW_SESSION_DAYS = 7;

/** Postgres's "insufficient privilege" */
const INSUFFICIENT_PRIVILEGE = '42501';

const failure = ({ message, code, status }: Failure): SupabaseError => {
  // PostgREST answers an anon role's denial with 401, so this comes before the status
  if (code === INSUFFICIENT_PRIVILEGE)
    return new SupabaseError('denied', message);
  if (status === 401 || status === 403 || code === 'PGRST301')
    return new SupabaseError('unauthorized', message);
  if (status === 0 || status >= 500)
    return new SupabaseError('network', message);
  return new SupabaseError('bad_response', message);
};

export const createSupabase = ({ url, anonKey }: SupabaseConfig) => {
  const client = createClient<Database>(url, anonKey, {
    auth: { persistSession: false }
  });

  const settle = <T>(result: {
    data: T | null;
    error: { message: string; code?: string } | null;
    status: number;
  }): T => {
    if (result.error)
      throw failure({
        message: result.error.message,
        code: result.error.code,
        status: result.status
      });
    if (result.data === null)
      throw new SupabaseError('bad_response', 'The reply had no rows');
    return result.data;
  };

  const attempt = async <T>(run: () => PromiseLike<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof SupabaseError) throw error;
      throw new SupabaseError(
        'network',
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  // The table is applied by hand after merge, so a missing one reads as no builds; any other error fails as usual
  const buildRows = (result: {
    data: BuildRow[] | null;
    error: { message: string; code?: string } | null;
    status: number;
  }): BuildRow[] =>
    result.error && MISSING_TABLE.includes(result.error.code ?? '')
      ? []
      : settle(result);

  // The newest samples of each container host still publishing, so a NUC gone silent hands the queue view on.
  // Any failure reads as no samples: the host is then not known to be silent, and its row keeps its QUEUE_WRITER_MIN.
  const schedulerSamples = async (
    rows: QueueStateRow[],
    now: Date
  ): Promise<Pick<HostMetricRow, 'host' | 'at'>[]> => {
    const hosts = rows
      .filter(
        (r) => publishing(r, now) && parseJob(r.job)?.host === 'container'
      )
      .map((r) => r.host);
    const each = await Promise.all(
      hosts.map(async (host) => {
        try {
          const { data, error } = await client
            .from('host_metrics')
            .select('host, at')
            .eq('host', host)
            .order('at', { ascending: false })
            .limit(HOST_SPACING_SAMPLES + 1);
          return error ? [] : (data ?? []);
        } catch {
          return [];
        }
      })
    );
    return each.flat();
  };

  const read = (): Promise<QueuePayloads> =>
    attempt(async () => {
      const now = new Date();
      const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
      const [states, runs, usageRows, activity, builds] = await Promise.all([
        client.from('queue_state').select('*'),
        client
          .from('runs')
          .select('*')
          .neq('outcome', 'idle')
          .gte('started_at', since.toISOString())
          .order('started_at', { ascending: false })
          .limit(RUNS_LIMIT),
        readAllPages(async (from, to) =>
          settle(
            await client
              .from('usage')
              .select('*')
              .gte('day', localDay(since))
              .order('id', { ascending: true })
              .range(from, to)
          )
        ),
        client
          .from('activity')
          .select('*')
          .order('at', { ascending: false })
          .limit(ACTIVITY_LIMIT),
        client.from('builds').select('*')
      ]);
      const queueStates = settle(states);
      const runsPayload = toRuns(
        queueStates,
        settle(runs),
        buildRows(builds),
        now,
        silentHosts(await schedulerSamples(queueStates, now), now)
      );
      return {
        runs: runsPayload,
        usage: toUsage(usageRows, now),
        activity: toActivity(settle(activity), runsPayload?.at ?? null)
      };
    });

  // Apart from `read`, so a host_metrics failure (a migration not yet applied) leaves the other tiles alone
  // The last 24 h plus the newest sample whatever its age, so a long outage reads as stale rather than empty
  const readHostMetrics = (): Promise<HostMetricRow[]> =>
    attempt(async () => {
      const since = new Date(Date.now() - DAY_MS).toISOString();
      const [rows, newest] = await Promise.all([
        // A sample a minute is 1440 rows, past one page; ordered down to the key so a page boundary neither repeats nor skips one
        readAllPages(
          async (from, to) =>
            settle(
              await client
                .from('host_metrics')
                .select('*')
                .gte('at', since)
                .order('at', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
            ),
          'host_metrics'
        ),
        client
          .from('host_metrics')
          .select('*')
          .order('at', { ascending: false })
          .limit(1)
      ]);
      const older = settle(newest).filter(
        (r) => !rows.some((w) => w.id === r.id)
      );
      return [...older, ...rows];
    });

  // Apart from `read`, so a plan_usage failure (a migration not yet applied) leaves the other tiles alone
  const readPlanUsage = (): Promise<PlanUsageRow[]> =>
    attempt(() => {
      const since = new Date(Date.now() - 8 * DAY_MS).toISOString();
      // Ordered down to the key, so a page boundary inside equal samples neither repeats nor skips a row
      return readAllPages(async (from, to) =>
        settle(
          await client
            .from('plan_usage')
            .select('*')
            .gte('sampled_at', since)
            .order('sampled_at', { ascending: true })
            .order('kind', { ascending: true })
            .order('resets_at', { ascending: true })
            .order('used_percentage', { ascending: true })
            .range(from, to)
        )
      );
    });

  // Apart from `read`, so a usage_hours failure (a migration not yet applied) leaves the other tiles alone
  const readUsageHours = (): Promise<UsageHourRow[]> =>
    attempt(() => {
      const since = new Date(
        Date.now() - USAGE_HOURS_DAYS * DAY_MS
      ).toISOString();
      return readAllPages(async (from, to) =>
        settle(
          await client
            .from('usage_hours')
            .select('*')
            .gte('hour', since)
            .order('hour', { ascending: true })
            .order('host', { ascending: true })
            .order('model', { ascending: true })
            .order('role', { ascending: true })
            .range(from, to)
        )
      );
    });

  // Apart from `read`, so a github_events failure (a migration not yet applied) leaves the other tiles alone
  const readGithubEvents = (): Promise<GithubEventRow[]> =>
    attempt(async () =>
      settle(
        await client
          .from('github_events')
          .select('*')
          .order('updated_at', { ascending: false })
          .limit(GITHUB_EVENTS_LIMIT)
      )
    );

  // The table is applied by hand after merge: a missing one reads as null, which the desk does not take for "no deploy".
  // Production runs only, so preview runs can never crowd an open one out of the newest
  const readDeployRuns = (): Promise<DeployRunRow[] | null> =>
    attempt(async () => {
      const result = await client
        .from('deploy_runs')
        .select('*')
        .eq('branch', 'main')
        .eq('event', 'push')
        .order('updated_at', { ascending: false })
        .limit(DEPLOY_RUNS_LIMIT);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? null
        : settle(result);
    });

  // Applied by hand after merge like deploy_runs: a missing table reads as null. Every row of the
  // runs readDeployRuns lists, all attempts, paged on a total order so no attempt is cut short
  const readDeployAppResults = (): Promise<DeployAppResultRow[] | null> =>
    attempt(async () => {
      const runs = await client
        .from('deploy_runs')
        .select('run_id')
        .eq('branch', 'main')
        .eq('event', 'push')
        .order('updated_at', { ascending: false })
        .limit(DEPLOY_RUNS_LIMIT);
      if (runs.error && MISSING_TABLE.includes(runs.error.code ?? ''))
        return null;
      const ids = [...new Set(settle(runs).map((r) => r.run_id))];
      if (!ids.length) return [];
      let missing = false;
      const rows = await readAllPages(async (from, to) => {
        const result = await client
          .from('deploy_app_results')
          .select('*')
          .in('run_id', ids)
          .order('run_id', { ascending: false })
          .order('run_attempt', { ascending: false })
          .order('name', { ascending: true })
          .range(from, to);
        if (result.error && MISSING_TABLE.includes(result.error.code ?? '')) {
          missing = true;
          return [];
        }
        return settle(result);
      }, 'deploy_app_results');
      return missing ? null : rows;
    });

  // The table is never pruned, so only the last `days` are read; paged by id, since heartbeats move last_seen between pages
  const readSessionsSince = (days: number): Promise<SessionRow[]> =>
    attempt(async () => {
      const since = new Date(Date.now() - days * DAY_MS).toISOString();
      const rows = await readAllPages(
        async (from, to) =>
          settle(
            await client
              .from('sessions')
              .select('*')
              .gte('last_seen', since)
              .order('id', { ascending: true })
              .range(from, to)
          ),
        'sessions'
      );
      return rows.sort(
        (a, b) => Date.parse(b.last_seen) - Date.parse(a.last_seen)
      );
    });

  const readSessions = (): Promise<SessionRow[]> => readSessionsSince(1);

  // The views are applied by hand after merge, so a missing one reads as no rows. A stay or wait
  // counts while it overlaps the window. Paged on a total order
  const readFlow = (): Promise<FlowPayload> =>
    attempt(async () => {
      const since = new Date(Date.now() - FLOW_DAYS * DAY_MS).toISOString();
      // Started or ended inside the window, or open and still on: the open `done`, `closed` and
      // `left` stays of every ticket ever are no use
      const inWindow = `started_at.gte.${since},ended_at.gte.${since}`;
      const segmentsOr = `${inWindow},and(ended_at.is.null,phase.not.in.(done,closed,left))`;
      const waitsOr = `${inWindow},ended_at.is.null`;
      const [segments, waits, sessions] = await Promise.all([
        readAllPages(async (from, to) => {
          const result = await client
            .from('flow_segments')
            .select('*')
            .or(segmentsOr)
            .order('started_at', { ascending: true })
            .order('ticket', { ascending: true })
            .order('phase', { ascending: true })
            .range(from, to);
          return result.error && MISSING_TABLE.includes(result.error.code ?? '')
            ? []
            : settle(result);
        }, 'flow_segments'),
        readAllPages(async (from, to) => {
          const result = await client
            .from('flow_waits')
            .select('*')
            .or(waitsOr)
            .order('started_at', { ascending: true })
            .order('ticket', { ascending: true })
            .order('reason', { ascending: true })
            .range(from, to);
          return result.error && MISSING_TABLE.includes(result.error.code ?? '')
            ? []
            : settle(result);
        }, 'flow_waits'),
        readSessionsSince(FLOW_SESSION_DAYS)
      ]);
      return { segments, waits, sessions };
    });

  // The table is applied by hand after merge, so a missing one reads as no commands; paged by id, like sessions.
  // The newest applied abandons come whatever their age: they end a session a long-silent host still names.
  // So does every filed chat draft, paged, since a draft is filed once and its button must not return.
  const readDeskCommands = (): Promise<DeskCommandRow[]> =>
    attempt(async () => {
      const since = new Date(Date.now() - DAY_MS).toISOString();
      const orMissing = (result: {
        data: DeskCommandRow[] | null;
        error: { message: string; code?: string } | null;
        status: number;
      }): DeskCommandRow[] =>
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const [recent, abandons, filed] = await Promise.all([
        readAllPages(
          async (from, to) =>
            orMissing(
              await client
                .from('desk_commands')
                .select('*')
                .gte('at', since)
                .order('id', { ascending: true })
                .range(from, to)
            ),
          'desk_commands'
        ),
        client
          .from('desk_commands')
          .select('*')
          .eq('kind', 'abandon')
          .eq('status', 'applied')
          .order('id', { ascending: false })
          .limit(ABANDONS_LIMIT)
          .then(orMissing),
        readAllPages(
          async (from, to) =>
            orMissing(
              await client
                .from('desk_commands')
                .select('*')
                .in('kind', ['chat-file', 'chat-edit'])
                .eq('status', 'applied')
                .order('id', { ascending: true })
                .range(from, to)
            ),
          'desk_commands'
        )
      ]);
      const byId = new Map(
        [...filed, ...abandons, ...recent].map((row) => [row.id, row])
      );
      return [...byId.values()].sort((a, b) => a.id - b.id);
    });

  // The table is applied by hand after merge, so a missing one reads as no snoozes; a handful of rows, so no paging
  const readSnoozes = (): Promise<SnoozeRow[]> =>
    attempt(async () => {
      const result = await client
        .from('snoozes')
        .select('*')
        .order('ticket', { ascending: true });
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // The tables are applied by hand after merge, so a missing one reads as no review; a row that does not parse reads as none too
  const readReviews = (): Promise<ReviewRecord | null> =>
    attempt(async () => {
      const result = await client
        .from('reviews')
        .select('*')
        .order('at', { ascending: false })
        .limit(1);
      if (result.error && MISSING_TABLE.includes(result.error.code ?? ''))
        return null;
      const row = settle(result)[0];
      return row ? parseReviewRow(row) : null;
    });

  // A dismissal holds for DISMISS_DAYS, as the review run reads them; newest first
  const readDismissals = (): Promise<DismissalRow[]> =>
    attempt(async () => {
      const since = new Date(Date.now() - DISMISS_DAYS * DAY_MS).toISOString();
      const result = await client
        .from('review_dismissals')
        .select('*')
        .gte('at', since)
        .order('at', { ascending: false })
        .limit(1000);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // A gap dismissal holds until the gap closes, so every row is read; newest first. A missing table reads as none
  const readGapDismissals = (): Promise<GapDismissalRow[]> =>
    attempt(async () => {
      const result = await client
        .from('gap_dismissals')
        .select('*')
        .order('at', { ascending: false })
        .limit(1000);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // The marks are few (the Activity mark today), so every row is read. A missing table reads as none
  const readDeskMarks = (): Promise<DeskMarkRow[]> =>
    attempt(async () => {
      const result = await client.from('desk_marks').select('*').limit(100);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // The chat migration is applied by hand after merge, so a missing table reads as no threads; the newest message first
  const readChatThreads = (): Promise<ChatThreadRow[]> =>
    attempt(async () => {
      const result = await client
        .from('chat_threads')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(CHAT_THREADS_LIMIT);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // The notices table is applied by hand after merge, so a missing one reads as no notices
  const readNotices = (): Promise<NoticeRow[]> =>
    attempt(async () => {
      const result = await client
        .from('notices')
        .select('*')
        .order('at', { ascending: false })
        .limit(200);
      return result.error && MISSING_TABLE.includes(result.error.code ?? '')
        ? []
        : settle(result);
    });

  // The guard tables are applied by hand after merge, so a missing one reads as no rows; a handful of rows, so no paging
  const readGuard = (): Promise<GuardConfig> =>
    attempt(async () => {
      const orEmpty = <T>(result: {
        data: T[] | null;
        error: { message: string; code?: string } | null;
        status: number;
      }): T[] =>
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const [holds, areas, record, suggestions] = await Promise.all([
        client
          .from('guard_holds')
          .select('*')
          .order('glob', { ascending: true }),
        client
          .from('guard_areas')
          .select('*')
          .order('area', { ascending: true }),
        client
          .from('guard_record')
          .select('*')
          .order('area', { ascending: true }),
        // Declined and accepted ones stay out: the unique index allows one open suggestion per area and level
        client
          .from('guard_suggestions')
          .select('*')
          .is('declined_at', null)
          .is('accepted_at', null)
          .order('at', { ascending: false })
          .limit(50)
      ]);
      // The record and the suggestions are extras on the page, so any failure of theirs reads as
      // none rather than costing the holds and levels
      return {
        holds: orEmpty(holds),
        areas: orEmpty(areas),
        record: record.error ? [] : (record.data ?? []),
        suggestions: suggestions.error ? [] : (suggestions.data ?? [])
      };
    });

  // The table is applied by the apply list after merge, so a missing one reads as no cards. New
  // cards arrive over Realtime, and the other refreshes and the tick read them again as a fallback
  const readSuggestionCards = (): Promise<SuggestionCardsPayload> =>
    attempt(async () => {
      const result = await client
        .from('suggestion_cards')
        .select('*')
        .order('reel_on', { ascending: false })
        .order('ticket', { ascending: true })
        .limit(200);
      const rows =
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const bucket = client.storage
        .from(SHOTS_BUCKET)
        .getPublicUrl('')
        .data.publicUrl.replace(/\/+$/, '');
      return { rows, bucket };
    });

  // The tables are applied by the apply list after merge, so a missing one reads as none; the index has a row per open ticket, so up to the writer's own 1000.
  // Only the newest run's proposals show, so only their accepts are read, however many there are in all.
  const readRefinement = (): Promise<RefinementPayload> =>
    attempt(async () => {
      const orEmpty = <T>(result: {
        data: T[] | null;
        error: { message: string; code?: string } | null;
        status: number;
      }): T[] =>
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const [latestRows, index] = await Promise.all([
        client
          .from('refinements')
          .select('*')
          .order('at', { ascending: false })
          .limit(1),
        client
          .from('ticket_index')
          .select('*')
          .order('score', { ascending: false })
          .order('ticket', { ascending: true })
          .limit(1000)
      ]);
      const latest = orEmpty(latestRows)[0] ?? null;
      const ids = Array.isArray(latest?.proposals)
        ? latest.proposals.flatMap((p) =>
            typeof p === 'object' &&
            p !== null &&
            'id' in p &&
            typeof p.id === 'string'
              ? [p.id]
              : []
          )
        : [];
      const accepts =
        ids.length === 0
          ? []
          : orEmpty(
              await client
                .from('refinement_accepts')
                .select(
                  'finding_id,at,actor,action,target,state,note,drafted_at,claimed_at'
                )
                .in('finding_id', ids)
            );
      return { latest, index: orEmpty(index), accepts };
    });

  // The tables are applied by hand after merge, so a missing one reads as none; both are short lists
  const readDeck = (): Promise<DeckPayload> =>
    attempt(async () => {
      const orEmpty = <T>(result: {
        data: T[] | null;
        error: { message: string; code?: string } | null;
        status: number;
      }): T[] =>
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const [later, pile] = await Promise.all([
        client
          .from('deck_later')
          .select('*')
          .order('ticket', { ascending: true })
          .limit(1000),
        client
          .from('dismiss_pile')
          .select('*')
          .order('at', { ascending: true })
          .limit(1000)
      ]);
      return { later: orEmpty(later), pile: orEmpty(pile) };
    });

  // The tenant_state table is applied by hand after merge, so a missing one reads as no rows; the newest fly-deployment build is the commit a tenant's machines should run
  const readTenants = (): Promise<TenantsPayload> =>
    attempt(async () => {
      const orEmpty = <T>(result: {
        data: T[] | null;
        error: { message: string; code?: string } | null;
        status: number;
      }): T[] =>
        result.error && MISSING_TABLE.includes(result.error.code ?? '')
          ? []
          : settle(result);
      const [rows, builds] = await Promise.all([
        client
          .from('tenant_state')
          .select('*')
          .order('key', { ascending: true }),
        client
          .from('builds')
          .select('*')
          .eq('workflow', 'fly-deployment.yml')
          .order('run_created_at', { ascending: false })
          .limit(1)
      ]);
      return { rows: orEmpty(rows), main: orEmpty(builds)[0]?.sha ?? null };
    });

  /**
   * `onChange` fires on a change and again each time the channel (re)joins, to
   * catch up on what was missed. `onStatus` gets false on a channel error, a
   * timeout or a close, and true on (re)joining, with the status behind it. `onIssue` gets each
   * `issue_events` row as it arrives, without debounce. `onHostMetrics` fires
   * (debounced) on a new `host_metrics` row, which `onChange` does not;
   * `onPlanUsage` on a new `plan_usage` row and `onUsageHours` on a new or
   * updated `usage_hours` row, likewise. `onGithub` gets each `github_events`
   * row as it arrives, without debounce; `onSessions` fires (debounced) on a
   * new or updated `sessions` row, which `onChange` hears too; `onDeskCommands`
   * fires (debounced) on a new or updated `desk_commands` row, and on each (re)join;
   * `onSnoozes` likewise on a new, updated or deleted `snoozes` row; `onReviews` on a new
   * `reviews` row and `onDismissals` on a new, updated or deleted `review_dismissals` row;
   * `onTenants` likewise on a new, updated or deleted `tenant_state` row; `onNotices` on a new or updated `notices` row;
   * `onGuard` on a new, updated or deleted `guard_holds` or `guard_areas` row, a new `area_events`
   * row, or a new or updated `guard_suggestions` row; `onGapDismissals` on a new, updated or deleted
   * `gap_dismissals` row; `onDeskMarks` on a new or updated `desk_marks` row; `onChatThreads` on a new
   * or updated `chat_threads` row, which every chat message moves; `onRefinement`
   * on a new or updated `refinements`, `ticket_index` or `refinement_accepts` row;
   * `onSuggestionCards` on a new or updated `suggestion_cards` row.
   */
  const subscribe = (
    onChange: () => void,
    onStatus?: (healthy: boolean, status: ChannelStatus) => void,
    onIssue?: (row: IssueEventRow) => void,
    onHostMetrics?: () => void,
    onPlanUsage?: () => void,
    onUsageHours?: () => void,
    onGithub?: (row: GithubEventRow) => void,
    onSessions?: () => void,
    onDeskCommands?: () => void,
    onSnoozes?: () => void,
    onReviews?: () => void,
    onDismissals?: () => void,
    onTenants?: () => void,
    onNotices?: () => void,
    onGuard?: () => void,
    onGapDismissals?: () => void,
    onDeskMarks?: () => void,
    onChatThreads?: () => void,
    onRefinement?: () => void,
    onDeck?: () => void,
    onSuggestionCards?: () => void
  ): (() => Promise<void>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hostTimer: ReturnType<typeof setTimeout> | undefined;
    let planTimer: ReturnType<typeof setTimeout> | undefined;
    let hoursTimer: ReturnType<typeof setTimeout> | undefined;
    let sessionsTimer: ReturnType<typeof setTimeout> | undefined;
    let commandsTimer: ReturnType<typeof setTimeout> | undefined;
    let snoozesTimer: ReturnType<typeof setTimeout> | undefined;
    let reviewsTimer: ReturnType<typeof setTimeout> | undefined;
    let dismissalsTimer: ReturnType<typeof setTimeout> | undefined;
    let tenantsTimer: ReturnType<typeof setTimeout> | undefined;
    let noticesTimer: ReturnType<typeof setTimeout> | undefined;
    let guardTimer: ReturnType<typeof setTimeout> | undefined;
    let gapDismissalsTimer: ReturnType<typeof setTimeout> | undefined;
    let deskMarksTimer: ReturnType<typeof setTimeout> | undefined;
    let chatThreadsTimer: ReturnType<typeof setTimeout> | undefined;
    let refinementTimer: ReturnType<typeof setTimeout> | undefined;
    let deckTimer: ReturnType<typeof setTimeout> | undefined;
    let cardsTimer: ReturnType<typeof setTimeout> | undefined;
    const changed = (): void => {
      clearTimeout(timer);
      timer = setTimeout(onChange, DEBOUNCE_MS);
    };
    const hostChanged = (): void => {
      clearTimeout(hostTimer);
      hostTimer = setTimeout(() => onHostMetrics?.(), DEBOUNCE_MS);
    };
    const planChanged = (): void => {
      clearTimeout(planTimer);
      planTimer = setTimeout(() => onPlanUsage?.(), DEBOUNCE_MS);
    };
    const hoursChanged = (): void => {
      clearTimeout(hoursTimer);
      hoursTimer = setTimeout(() => onUsageHours?.(), DEBOUNCE_MS);
    };
    const sessionsChanged = (): void => {
      clearTimeout(sessionsTimer);
      sessionsTimer = setTimeout(() => onSessions?.(), DEBOUNCE_MS);
    };
    const commandsChanged = (): void => {
      clearTimeout(commandsTimer);
      commandsTimer = setTimeout(() => onDeskCommands?.(), DEBOUNCE_MS);
    };
    const snoozesChanged = (): void => {
      clearTimeout(snoozesTimer);
      snoozesTimer = setTimeout(() => onSnoozes?.(), DEBOUNCE_MS);
    };
    const reviewsChanged = (): void => {
      clearTimeout(reviewsTimer);
      reviewsTimer = setTimeout(() => onReviews?.(), DEBOUNCE_MS);
    };
    const dismissalsChanged = (): void => {
      clearTimeout(dismissalsTimer);
      dismissalsTimer = setTimeout(() => onDismissals?.(), DEBOUNCE_MS);
    };
    const gapDismissalsChanged = (): void => {
      clearTimeout(gapDismissalsTimer);
      gapDismissalsTimer = setTimeout(() => onGapDismissals?.(), DEBOUNCE_MS);
    };
    const deskMarksChanged = (): void => {
      clearTimeout(deskMarksTimer);
      deskMarksTimer = setTimeout(() => onDeskMarks?.(), DEBOUNCE_MS);
    };
    const chatThreadsChanged = (): void => {
      clearTimeout(chatThreadsTimer);
      chatThreadsTimer = setTimeout(() => onChatThreads?.(), DEBOUNCE_MS);
    };
    const refinementChanged = (): void => {
      clearTimeout(refinementTimer);
      refinementTimer = setTimeout(() => onRefinement?.(), DEBOUNCE_MS);
    };
    const deckChanged = (): void => {
      clearTimeout(deckTimer);
      deckTimer = setTimeout(() => onDeck?.(), DEBOUNCE_MS);
    };
    const cardsChanged = (): void => {
      clearTimeout(cardsTimer);
      cardsTimer = setTimeout(() => onSuggestionCards?.(), DEBOUNCE_MS);
    };
    const tenantsChanged = (): void => {
      clearTimeout(tenantsTimer);
      tenantsTimer = setTimeout(() => onTenants?.(), DEBOUNCE_MS);
    };
    const noticesChanged = (): void => {
      clearTimeout(noticesTimer);
      noticesTimer = setTimeout(() => onNotices?.(), DEBOUNCE_MS);
    };
    const guardChanged = (): void => {
      clearTimeout(guardTimer);
      guardTimer = setTimeout(() => onGuard?.(), DEBOUNCE_MS);
    };
    let channel = client.channel('desk');
    for (const table of [
      'queue_state',
      'runs',
      'usage',
      'activity',
      'sessions'
    ] as const) {
      for (const event of ['INSERT', 'UPDATE'] as const) {
        channel = channel.on(
          'postgres_changes',
          { event, schema: 'public', table },
          changed
        );
      }
    }
    for (const event of ['INSERT', 'UPDATE'] as const) {
      channel = channel.on(
        'postgres_changes',
        { event, schema: 'public', table: 'issue_events' },
        (payload) => {
          const row = toIssueEvent(payload.new);
          if (row) onIssue?.(row);
        }
      );
      channel = channel.on(
        'postgres_changes',
        { event, schema: 'public', table: 'sessions' },
        sessionsChanged
      );
    }
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        onStatus?.(true, status);
        onChange();
      } else if (
        status === 'CHANNEL_ERROR' ||
        status === 'TIMED_OUT' ||
        status === 'CLOSED'
      ) {
        onStatus?.(false, status);
      }
    });
    // Its own channel, so a deploy_runs table not yet applied costs the deploy motion only
    let deployRuns = client.channel('desk-deploy-runs');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      deployRuns = deployRuns.on(
        'postgres_changes',
        { event, schema: 'public', table: 'deploy_runs' },
        changed
      );
    }
    // A (re)join catches up on a run that moved while it was away
    deployRuns.subscribe((status) => {
      if (status === 'SUBSCRIBED') changed();
    });
    // Its own channel too, so a deploy_app_results table not yet applied costs the per-app results only
    let deployApps = client.channel('desk-deploy-app-results');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      deployApps = deployApps.on(
        'postgres_changes',
        { event, schema: 'public', table: 'deploy_app_results' },
        changed
      );
    }
    deployApps.subscribe((status) => {
      if (status === 'SUBSCRIBED') changed();
    });
    // Its own channel too, so a github_events table missing from the publication costs the PR states only
    let github = client.channel('desk-github');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      github = github.on(
        'postgres_changes',
        { event, schema: 'public', table: 'github_events' },
        (payload) => {
          const row = toGithubEvent(payload.new);
          if (row) onGithub?.(row);
        }
      );
    }
    github.subscribe();
    // Its own channel, so a missing host_metrics table fails only this one; the status is ignored
    const hostChannel = client
      .channel('desk-host')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'host_metrics' },
        hostChanged
      )
      .subscribe();
    // Its own channel, so that before the builds migration is applied a refused
    // subscription costs the badges only, never the desk's health or its other updates
    let builds = client.channel('desk-builds');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      builds = builds.on(
        'postgres_changes',
        { event, schema: 'public', table: 'builds' },
        changed
      );
    }
    // A (re)join catches up on a build that landed while it was away
    builds.subscribe((status) => {
      if (status === 'SUBSCRIBED') changed();
    });
    // Its own channel, so before the desk_commands migration is applied a refused subscription costs the commands only
    let commands = client.channel('desk-commands');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      commands = commands.on(
        'postgres_changes',
        { event, schema: 'public', table: 'desk_commands' },
        commandsChanged
      );
    }
    // A (re)join catches up on a command that changed while it was away
    commands.subscribe((status) => {
      if (status === 'SUBSCRIBED') commandsChanged();
    });
    // Its own channel too, so before the snoozes migration is applied a refused subscription costs the snoozes only
    let snoozes = client.channel('desk-snoozes');
    for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
      snoozes = snoozes.on(
        'postgres_changes',
        { event, schema: 'public', table: 'snoozes' },
        snoozesChanged
      );
    }
    // A (re)join catches up on a snooze that changed while it was away
    snoozes.subscribe((status) => {
      if (status === 'SUBSCRIBED') snoozesChanged();
    });
    // Their own channels too, so before the reviews migration is applied a refused subscription costs the review only
    let reviews = client.channel('desk-reviews');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      reviews = reviews.on(
        'postgres_changes',
        { event, schema: 'public', table: 'reviews' },
        reviewsChanged
      );
    }
    // A (re)join catches up on a review that landed while it was away
    reviews.subscribe((status) => {
      if (status === 'SUBSCRIBED') reviewsChanged();
    });
    let dismissals = client.channel('desk-dismissals');
    for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
      dismissals = dismissals.on(
        'postgres_changes',
        { event, schema: 'public', table: 'review_dismissals' },
        dismissalsChanged
      );
    }
    dismissals.subscribe((status) => {
      if (status === 'SUBSCRIBED') dismissalsChanged();
    });
    // Its own channel too, so before the gap_dismissals migration is applied a refused subscription costs the gap dismissals only
    let gapDismissals = client.channel('desk-gap-dismissals');
    for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
      gapDismissals = gapDismissals.on(
        'postgres_changes',
        { event, schema: 'public', table: 'gap_dismissals' },
        gapDismissalsChanged
      );
    }
    // A (re)join catches up on a row that changed while it was away
    gapDismissals.subscribe((status) => {
      if (status === 'SUBSCRIBED') gapDismissalsChanged();
    });
    // Its own channel too, so before the desk_marks migration is applied a refused subscription costs the marks only
    let deskMarks = client.channel('desk-marks');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      deskMarks = deskMarks.on(
        'postgres_changes',
        { event, schema: 'public', table: 'desk_marks' },
        deskMarksChanged
      );
    }
    // A (re)join catches up on a mark that moved while it was away
    deskMarks.subscribe((status) => {
      if (status === 'SUBSCRIBED') deskMarksChanged();
    });
    // Its own channel too, so before the chat migration is applied a refused subscription costs the chat only
    let chatThreads = client.channel('desk-chat-threads');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      chatThreads = chatThreads.on(
        'postgres_changes',
        { event, schema: 'public', table: 'chat_threads' },
        chatThreadsChanged
      );
    }
    // A (re)join catches up on a thread that moved while it was away
    chatThreads.subscribe((status) => {
      if (status === 'SUBSCRIBED') chatThreadsChanged();
    });
    // Its own channel too, so before the refinement migrations are applied a refused subscription costs the Refinement page only
    let refinement = client.channel('desk-refinement');
    for (const table of [
      'refinements',
      'ticket_index',
      'refinement_accepts'
    ] as const) {
      for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
        refinement = refinement.on(
          'postgres_changes',
          { event, schema: 'public', table },
          refinementChanged
        );
      }
    }
    // A (re)join catches up on a row that changed while it was away
    refinement.subscribe((status) => {
      if (status === 'SUBSCRIBED') refinementChanged();
    });
    // Its own channel too, so before the deck migration is applied a refused subscription costs the Not ready deck only
    let deck = client.channel('desk-deck');
    for (const table of ['deck_later', 'dismiss_pile'] as const) {
      for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
        deck = deck.on(
          'postgres_changes',
          { event, schema: 'public', table },
          deckChanged
        );
      }
    }
    // A (re)join catches up on a row that changed while it was away
    deck.subscribe((status) => {
      if (status === 'SUBSCRIBED') deckChanged();
    });
    // Its own channel too, so before the realtime migration is applied a refused subscription costs Cinema only
    let cards = client.channel('desk-cinema');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      cards = cards.on(
        'postgres_changes',
        { event, schema: 'public', table: 'suggestion_cards' },
        cardsChanged
      );
    }
    // A (re)join catches up on a card that landed while it was away
    cards.subscribe((status) => {
      if (status === 'SUBSCRIBED') cardsChanged();
    });
    // Its own channel too, so before the tenant_state migration is applied a refused subscription costs the tenant view only
    let tenants = client.channel('desk-tenants');
    for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
      tenants = tenants.on(
        'postgres_changes',
        { event, schema: 'public', table: 'tenant_state' },
        tenantsChanged
      );
    }
    // A (re)join catches up on a row that changed while it was away
    tenants.subscribe((status) => {
      if (status === 'SUBSCRIBED') tenantsChanged();
    });
    // Its own channel too, so before the notices migration is applied a refused subscription costs the notices only
    let notices = client.channel('desk-notices');
    for (const event of ['INSERT', 'UPDATE'] as const) {
      notices = notices.on(
        'postgres_changes',
        { event, schema: 'public', table: 'notices' },
        noticesChanged
      );
    }
    // A (re)join catches up on a notice that landed while it was away
    notices.subscribe((status) => {
      if (status === 'SUBSCRIBED') noticesChanged();
    });
    // Its own channel too, so before the guard migration is applied a refused subscription costs the guard page only
    let guard = client.channel('desk-guard');
    for (const table of ['guard_holds', 'guard_areas'] as const) {
      for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
        guard = guard.on(
          'postgres_changes',
          { event, schema: 'public', table },
          guardChanged
        );
      }
    }
    // A (re)join catches up on a row that changed while it was away
    guard.subscribe((status) => {
      if (status === 'SUBSCRIBED') guardChanged();
    });
    // The record's own channel, so before the area record migration is applied a refused subscription costs the record only, never the hold and level updates
    const record = client
      .channel('desk-record')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'area_events' },
        guardChanged
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'guard_suggestions' },
        guardChanged
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'guard_suggestions' },
        guardChanged
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') guardChanged();
      });
    // One channel per plan usage table too, so a missing one fails only its own data
    const planChannel = client
      .channel('desk-plan')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'plan_usage' },
        planChanged
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'plan_usage' },
        planChanged
      )
      .subscribe();
    const hoursChannel = client
      .channel('desk-hours')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'usage_hours' },
        hoursChanged
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'usage_hours' },
        hoursChanged
      )
      .subscribe();
    return () => {
      clearTimeout(timer);
      clearTimeout(hostTimer);
      clearTimeout(planTimer);
      clearTimeout(hoursTimer);
      clearTimeout(sessionsTimer);
      clearTimeout(commandsTimer);
      clearTimeout(snoozesTimer);
      clearTimeout(reviewsTimer);
      clearTimeout(dismissalsTimer);
      clearTimeout(gapDismissalsTimer);
      clearTimeout(deskMarksTimer);
      clearTimeout(chatThreadsTimer);
      clearTimeout(refinementTimer);
      clearTimeout(deckTimer);
      clearTimeout(cardsTimer);
      clearTimeout(tenantsTimer);
      clearTimeout(noticesTimer);
      clearTimeout(guardTimer);
      // Resolves once every channel is gone; a resubscribe before that gets the old one back
      return Promise.allSettled(
        [
          channel,
          github,
          hostChannel,
          builds,
          deployRuns,
          deployApps,
          commands,
          snoozes,
          reviews,
          dismissals,
          gapDismissals,
          deskMarks,
          chatThreads,
          refinement,
          deck,
          cards,
          tenants,
          notices,
          guard,
          record,
          planChannel,
          hoursChannel
        ].map((c) => client.removeChannel(c))
      ).then(() => undefined);
    };
  };

  const check = (): Promise<void> =>
    attempt(async () => {
      settle(await client.from('queue_state').select('host').limit(1));
    });

  return {
    read,
    readHostMetrics,
    readPlanUsage,
    readUsageHours,
    readGithubEvents,
    readDeployRuns,
    readDeployAppResults,
    readSessions,
    readFlow,
    readDeskCommands,
    readSnoozes,
    readReviews,
    readDismissals,
    readGapDismissals,
    readDeskMarks,
    readChatThreads,
    readTenants,
    readNotices,
    readGuard,
    readSuggestionCards,
    readRefinement,
    readDeck,
    subscribe,
    check
  };
};
