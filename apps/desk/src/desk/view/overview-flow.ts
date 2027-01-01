import {
  DEPLOY_RUNS_LIMIT,
  type DeckLaterRow,
  type FlowSegmentRow,
  GITHUB_EVENTS_LIMIT,
  RUNS_LIMIT,
  USAGE_HOURS_DAYS,
  WINDOW_DAYS
} from '../../supabase';
import type { TenantsView } from '../../tenants/status';
import { DAY_MS, HOUR_MS, STOCKHOLM, dayKey, dayTime, hhmm } from '../format';
import { type Model, type PlanKind, agentState, issueIndex } from '../model';
import { openApply } from '../parsers';
import type { DeskData, QueueTab, RefineFilter } from '../state';

import { deckFromData } from './deck';
import { dayStart, stockholmAt } from './flow';
import { ready } from './overview';
import { refinementView } from './refinement';

// The Overview's In flight, Decide, Since you last looked and Coming up sections: where the tickets stand
// between ready and done, what waits for a decision, what happened since the last visit and what is due.
// Pure; the page draws them. A source not loaded gives null, never a zero.

/** The pages and Queue tabs a section opens */
export type FlowTarget =
  | { page: 'queue'; tab: QueueTab }
  | { page: 'activity' }
  | { page: 'cinema' }
  | { page: 'refinement' }
  | { page: 'agent' };

// ---------- In flight ----------

export const STAGES = [
  'ready',
  'planned',
  'working',
  'review',
  'merging',
  'applying',
  'verifying',
  'done-today'
] as const;

export type Stage = (typeof STAGES)[number];

type OpenStage = Exclude<Stage, 'done-today'>;

/** What a stage's tile is called and where it opens */
export const STAGE_TARGET = {
  ready: { title: 'Ready', link: { page: 'queue', tab: 'table' } },
  planned: { title: 'Planned', link: { page: 'queue', tab: 'table' } },
  working: { title: 'Working', link: { page: 'queue', tab: 'table' } },
  review: { title: 'Review', link: { page: 'queue', tab: 'prs' } },
  merging: { title: 'Merging', link: { page: 'queue', tab: 'prs' } },
  applying: { title: 'Applying', link: { page: 'queue', tab: 'loops' } },
  verifying: { title: 'Verifying', link: { page: 'queue', tab: 'loops' } },
  'done-today': { title: 'Done today', link: { page: 'activity' } }
} as const satisfies Record<Stage, { title: string; link: FlowTarget }>;

/** How long the oldest ticket may sit in a stage before it warns, in hours */
export const STAGE_LIMIT_H: Record<OpenStage, number> = {
  ready: 24,
  planned: 12,
  working: 3,
  review: 24,
  merging: 1,
  applying: 2,
  verifying: 24
};

/** The `flow_segments` phase a stage's stay is recorded as; none for a stage the table does not time */
const SEGMENT_PHASE: Record<OpenStage, FlowSegmentRow['phase'] | null> = {
  ready: 'queued',
  planned: 'planned',
  working: 'working',
  review: 'review',
  merging: 'merging',
  applying: null,
  verifying: null
};

/** Tickets shown by id before the rest count as `more` */
const IDS_SHOWN = 2;

export type FlightStage = {
  stage: Stage;
  title: string;
  /** Tickets in the stage; null for Done today while the flow is not loaded */
  count: number | null;
  /** At most IDS_SHOWN tickets, the longest in the stage first */
  ids: string[];
  /** Tickets beyond `ids` */
  more: number;
  /** How long the oldest ticket has been there, in ms; null without a timed stay */
  oldestMs: number | null;
  /** The oldest ticket has passed the stage's limit */
  warn: boolean;
  link: FlowTarget;
};

/** The stages the watch says a ticket's PR has left the review for */
const PAST_REVIEW = new Set(['queued', 'merged', 'closed']);

/** How long each ticket has been in its open `phase` stay, in ms */
const openAges = (
  segments: readonly FlowSegmentRow[],
  phase: FlowSegmentRow['phase'],
  now: number
): Map<string, number> => {
  const ages = new Map<string, number>();
  for (const s of segments) {
    if (s.phase !== phase || s.ended_at !== null) continue;
    const age = now - Date.parse(s.started_at);
    if (Number.isNaN(age)) continue;
    ages.set(s.ticket, Math.max(ages.get(s.ticket) ?? 0, age));
  }
  return ages;
};

/** The stage's tickets as the queue holds them now */
const ticketsOf = (
  m: Pick<Model, 'all' | 'watch' | 'apply' | 'next'>
): Record<OpenStage, string[]> => {
  const byState = (state: string, leftReview = false): string[] =>
    m.all
      .filter(
        (i) =>
          agentState(i) === state &&
          // A merged ticket can still carry agent:review
          !(leftReview && PAST_REVIEW.has(m.watch.get(i.id)?.entry.state ?? ''))
      )
      .map((i) => i.id);
  return {
    ready: byState('ready'),
    planned: byState('planned'),
    working: byState('working'),
    review: byState('review', true),
    merging: [...m.watch]
      .filter(([, w]) => w.entry.state === 'queued')
      .map(([ticket]) => ticket),
    applying: [...m.apply]
      .filter(([, items]) => openApply(items).length > 0)
      .map(([ticket]) => ticket),
    verifying: m.next
      .filter((x) => x.reason === 'merge checks')
      .map((x) => x.ticket)
  };
};

/**
 * The stages a ticket passes between ready and done, with how many are in each and how long the oldest
 * has waited. Null while the queue is not loaded. Without the flow's segments no age is known and Done
 * today has no count
 */
export const inFlight = (
  m: Pick<Model, 'all' | 'watch' | 'apply' | 'next' | 'runs'>,
  segments: readonly FlowSegmentRow[] | null,
  now: Date
): FlightStage[] | null => {
  if (m.runs === null) return null;
  const t = now.getTime();
  const tickets = ticketsOf(m);
  return STAGES.map((stage): FlightStage => {
    const { title, link } = STAGE_TARGET[stage];
    if (stage === 'done-today') {
      const from = dayStart(t);
      const to = dayStart(t, -1);
      const done = new Set(
        (segments ?? [])
          .filter((s) => {
            const at = Date.parse(s.started_at);
            return s.phase === 'done' && at >= from && at < to;
          })
          .map((s) => s.ticket)
      );
      return {
        stage,
        title,
        count: segments === null ? null : done.size,
        ids: [...done].slice(0, IDS_SHOWN),
        more: Math.max(0, done.size - IDS_SHOWN),
        oldestMs: null,
        warn: false,
        link
      };
    }
    const phase = SEGMENT_PHASE[stage];
    const ages =
      segments === null || phase === null
        ? new Map<string, number>()
        : openAges(segments, phase, t);
    const own = tickets[stage];
    const known = own.flatMap((id) => ages.get(id) ?? []);
    const oldestMs = known.length ? Math.max(...known) : null;
    const ids = [...own].sort(
      (a, b) => (ages.get(b) ?? -1) - (ages.get(a) ?? -1)
    );
    return {
      stage,
      title,
      count: own.length,
      ids: ids.slice(0, IDS_SHOWN),
      more: Math.max(0, own.length - IDS_SHOWN),
      oldestMs,
      warn: oldestMs !== null && oldestMs > STAGE_LIMIT_H[stage] * HOUR_MS,
      link
    };
  });
};

// ---------- Decide ----------

export const DECIDES = ['not-ready', 'cinema', 'refinement'] as const;

export type DecideKey = (typeof DECIDES)[number];

/** What a Decide row is called and where it opens; the chat's cards are left out on purpose */
export const DECIDE_TARGET = {
  'not-ready': {
    title: 'Not ready',
    link: { page: 'queue', tab: 'not-ready' }
  },
  cinema: { title: 'Cinema', link: { page: 'cinema' } },
  refinement: { title: 'Refinement', link: { page: 'refinement' } }
} as const satisfies Record<DecideKey, { title: string; link: FlowTarget }>;

export type DecideRow = {
  key: DecideKey;
  title: string;
  /** What waits for a decision; null while its source is not loaded */
  count: number | null;
  /** Not ready only: cards whose title or description changed in the last 24 hours; null elsewhere or unloaded */
  changed: number | null;
  link: FlowTarget;
};

const ALL_PROPOSALS: RefineFilter = { proposalsOnly: false, project: 'all' };

/** The decisions that wait, in the order of DECIDES */
export const decideCounts = (
  m: Pick<Model, 'v' | 'notReady' | 'watch' | 'sentry' | 'ideasPending'>,
  data: Pick<
    DeskData,
    | 'deck'
    | 'ideas'
    | 'refinement'
    | 'reviews'
    | 'dismissals'
    | 'buckets'
    | 'closed'
    | 'done'
    | 'storedAt'
  >,
  now: Date
): DecideRow[] => {
  const t = now.getTime();
  // The deck's pile and put-off rows are part of what the cards leave out
  const deckLoaded = m.v !== null && data.deck !== null;
  const cards = deckLoaded
    ? deckFromData(m, data, ALL_PROPOSALS, now).cards
    : [];
  const changed = cards.filter((c) => {
    const at = Date.parse(c.changedAt ?? '');
    return !Number.isNaN(at) && at <= t && t - at < DAY_MS;
  }).length;
  const rows: Record<DecideKey, Pick<DecideRow, 'count' | 'changed'>> = {
    'not-ready': {
      count: deckLoaded ? cards.length : null,
      changed: deckLoaded ? changed : null
    },
    cinema: {
      count: data.ideas === null ? null : m.ideasPending.length,
      changed: null
    },
    refinement: {
      count:
        data.refinement === null
          ? null
          : (refinementView(
              data.refinement,
              data.dismissals,
              ALL_PROPOSALS,
              now,
              issueIndex(data)
            )?.run?.open ?? 0),
      changed: null
    }
  };
  return DECIDES.map((key) => ({
    key,
    ...DECIDE_TARGET[key],
    ...rows[key]
  }));
};

// ---------- Since you last looked ----------

/** A count; `atLeast` when its source does not reach back to the mark, so the true figure may be higher */
export type Tally = { value: number; atLeast: boolean };

export type Digest = {
  /** The time counted from, in ms: the mark, or 24 hours before now without one */
  since: number;
  /** Counted from a mark; false for the last 24 hours */
  marked: boolean;
  /** PRs merged; null while the GitHub events are not loaded */
  merged: Tally | null;
  /** Green deploy runs of main's pushes; null while the deploy runs are not loaded */
  deployed: Tally | null;
  /** Open tickets created, of any kind: the queue's, Not ready and ideas; the closed ones are gone from the sources; null while the Linear status buckets are not loaded */
  filed: Tally | null;
  /** Sentry issues first seen in production and still unresolved; null while the tenants are not loaded or none carries the read */
  sentry: Tally | null;
  /** Agent runs started, idle ones left out; null while the runs are not loaded */
  runs: Tally | null;
  /** What the agent spent, in dollars of the hours the mark falls in and after; null while the usage is not loaded */
  spend: { usd: number; atLeast: boolean } | null;
};

/** How far back the tenants' fresh Sentry issues reach */
const FRESH_SENTRY_MS = DAY_MS;

/** The earliest time a source of newest-first `rows` capped at `limit` covers: all of time while it is not full */
const cappedReach = (times: readonly number[], limit: number): number =>
  times.length >= limit ? Math.min(...times) : -Infinity;

const timeMs = (iso: string | null | undefined): number =>
  Date.parse(iso ?? '');

/**
 * What happened since `mark` (ms, the last time the Overview was left; null counts the last 24 hours).
 * Each source reaches back only so far: the GitHub events and deploy runs are the newest rows up to a
 * cap, the runs a window and a cap, the hourly usage eight days, the fresh Sentry issues a day. A count
 * whose source starts after the mark says `atLeast`. `bucketsReady` is whether the Linear status buckets
 * have loaded
 */
export const digestOf = (
  mark: number | null,
  m: Pick<Model, 'all' | 'notReady' | 'ideasPending' | 'runs'>,
  view: TenantsView,
  data: Pick<DeskData, 'githubEvents' | 'deployRuns' | 'usageHours'>,
  bucketsReady: boolean,
  now: Date
): Digest => {
  const t = now.getTime();
  const since = mark === null ? t - DAY_MS : Math.min(mark, t);
  const tally = (value: number, reach: number): Tally => ({
    value,
    atLeast: since < reach
  });

  const events = data.githubEvents;
  const merged = events
    ? tally(
        new Set(
          events
            .filter(
              (e) =>
                e.action === 'pull_request:merged' &&
                e.pr !== null &&
                timeMs(e.updated_at) > since
            )
            .map((e) => e.pr)
        ).size,
        cappedReach(
          events.map((e) => timeMs(e.updated_at)),
          GITHUB_EVENTS_LIMIT
        )
      )
    : null;

  const deploys = data.deployRuns;
  const deployed = deploys
    ? tally(
        new Set(
          deploys
            .filter(
              (r) =>
                r.branch === 'main' &&
                r.event === 'push' &&
                r.conclusion === 'success' &&
                timeMs(r.updated_at) > since
            )
            .map((r) => r.run_id)
        ).size,
        cappedReach(
          deploys.map((r) => timeMs(r.updated_at)),
          DEPLOY_RUNS_LIMIT
        )
      )
    : null;

  const created = new Map<string, number>();
  for (const i of [...m.all, ...m.ideasPending])
    created.set(i.id, timeMs(i.createdAt));
  for (const r of m.notReady) created.set(r.ticket, timeMs(r.createdAt));
  // The queue's tickets are empty until the status buckets load, which is not a count of none
  const filed: Tally | null = bucketsReady
    ? {
        value: [...created.values()].filter((at) => at > since).length,
        atLeast: false
      }
    : null;

  const v = ready(view);
  // A row without the read (an old row, a failed read) says nothing about Sentry
  const read = (
    v ? [...v.tenants, ...(v.shared ? [v.shared] : [])] : []
  ).flatMap((e) => (e.row.sentry?.fresh ? [e.row.sentry.fresh] : []));
  const sentry =
    read.length > 0
      ? tally(
          new Set(
            read
              .flat()
              .filter((i) => timeMs(i.firstSeen) > since)
              .map((i) => i.shortId)
          ).size,
          t - FRESH_SENTRY_MS
        )
      : null;

  const rows = m.runs?.rows ?? null;
  const windowStart = t - WINDOW_DAYS * DAY_MS;
  const runs = rows
    ? tally(
        rows.filter((r) => timeMs(r.started) > since).length,
        Math.max(
          windowStart,
          cappedReach(
            rows.map((r) => timeMs(r.started)),
            RUNS_LIMIT
          )
        )
      )
    : null;

  // An hour row is the hour that starts at its time, so the mark's own hour counts whole
  const from = Math.floor(since / HOUR_MS) * HOUR_MS;
  const spend = data.usageHours
    ? {
        usd: data.usageHours
          .filter((r) => timeMs(r.hour) >= from)
          .reduce((sum, r) => sum + r.cost_usd, 0),
        atLeast: since < t - USAGE_HOURS_DAYS * DAY_MS
      }
    : null;

  return {
    since,
    marked: mark !== null,
    merged,
    deployed,
    filed,
    sentry,
    runs,
    spend
  };
};

/** Where the digest counts from, for its header: `yesterday 22:10`, another day's time, or `last 24 h` without a mark */
export const sinceLabel = (
  digest: Pick<Digest, 'since' | 'marked'>,
  now: Date
): string => {
  if (!digest.marked) return 'last 24 h';
  const t = now.getTime();
  return dayKey(digest.since) === dayKey(t - DAY_MS)
    ? `yesterday ${hhmm(digest.since)}`
    : dayTime(digest.since, t);
};

// ---------- Coming up ----------

/** The zone an entry's time is read in: the host's Stockholm clock, or the browser's own */
export type ComingZone = 'stockholm' | 'local';

export type Coming = {
  /** When, in ms; never before now */
  at: number;
  /** The zone to show `at` in */
  zone: ComingZone;
  what: string;
  link: FlowTarget;
};

const PLAN_LABEL: Record<PlanKind, string> = {
  five_hour: 'The five-hour plan limit resets',
  seven_day: 'The weekly plan limit resets'
};

/** Local midnight of a `YYYY-MM-DD` day, as the deck reads a put-off's `until`; null when it does not parse */
const dayMs = (day: string): number | null => {
  const at = new Date(`${day}T00:00:00`).getTime();
  return Number.isNaN(at) ? null : at;
};

/** `YYYY-MM-DD` of an instant's Stockholm day, which sorts as the days do */
const stockholmDay = (t: number): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: STOCKHOLM,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(t);

/** The next reel's time and what it brings; null while the host reports none, suggestions are off or Linear did not answer */
const nextReel = (next: Model['suggest']['next'], now: Date): Coming | null => {
  if (!next || next.state === 'off' || next.state === 'unavailable')
    return null;
  const today = stockholmDay(now.getTime());
  // The host's day and hour are Stockholm's; a day that is not one or already past is today
  const day =
    next.next !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(next.next) &&
    next.next >= today
      ? next.next
      : today;
  const [y, m, d] = day.split('-').map(Number);
  // A reel due today whose hour has passed waits for the next run, so it is due now
  const at = Math.max(
    now.getTime(),
    stockholmAt(y, m, d, next.hour) ?? now.getTime()
  );
  const quotas = (next.lanes ?? [])
    .filter((l) => l.quota > 0)
    .map((l) => ` · ${l.lane} ${l.open}/${l.quota}`)
    .join('');
  const room =
    next.state !== 'skipped' && next.cards !== null && next.cards > 0
      ? ` · up to ${next.cards} new`
      : '';
  return {
    at,
    zone: 'stockholm',
    what: `${next.state === 'skipped' ? 'Next reel try' : 'Next reel'}${room}${quotas}`,
    link: { page: 'cinema' }
  };
};

/**
 * What is due, soonest first: the next reel, the plan limits' resets and the days Later cards come
 * back. The weekly refinement is left out: nothing says when it runs
 */
export const comingUp = (
  m: Pick<Model, 'suggest' | 'plan' | 'notReady'>,
  later: readonly DeckLaterRow[] | null,
  now: Date
): Coming[] => {
  const t = now.getTime();
  const events: Coming[] = [];
  const reel = nextReel(m.suggest.next, now);
  if (reel) events.push(reel);
  for (const w of Object.values(m.plan))
    if (w && !w.reset && w.resetsAt.getTime() > t)
      events.push({
        at: w.resetsAt.getTime(),
        zone: 'local',
        what: PLAN_LABEL[w.kind],
        link: { page: 'agent' }
      });
  const days = new Map<number, string[]>();
  for (const row of later ?? []) {
    const at = row.until === null ? null : dayMs(row.until);
    if (at === null || at <= t) continue;
    days.set(at, [...(days.get(at) ?? []), row.ticket]);
  }
  for (const [at, tickets] of days) {
    const title =
      tickets.length === 1
        ? m.notReady.find((r) => r.ticket === tickets[0])?.title
        : null;
    events.push({
      at,
      zone: 'local',
      what:
        tickets.length === 1
          ? `${tickets[0]}${title ? ` · ${title}` : ''} comes back to Not ready`
          : `${tickets.length} Later cards come back to Not ready`,
      link: { page: 'queue', tab: 'not-ready' }
    });
  }
  return events.sort((a, b) => a.at - b.at);
};
