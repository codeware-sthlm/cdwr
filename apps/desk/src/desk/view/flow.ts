import { findingId } from '@codeware/shared/util/agent-review';

import type { FlowSegmentRow, FlowWaitRow, SessionRow } from '../../supabase';
import { DAY_MS, HOUR_MS, STOCKHOLM } from '../format';

// The numbers of the Flow page: where tickets spent their time in the last week, and what that asks of you

type Phase = FlowSegmentRow['phase'];
type WaitReason = FlowWaitRow['reason'];

/** The phase groups the page shows, in order. A planned ticket waits for a run, so it counts as queued */
export const GROUPS = [
  'queued',
  'working',
  'waiting',
  'review',
  'merging'
] as const;
export type FlowGroup = (typeof GROUPS)[number];

// `done`, `closed` and `left` start no stay, they end the ticket's last one
const GROUP_OF = {
  queued: 'queued',
  planned: 'queued',
  working: 'working',
  'needs-input': 'waiting',
  review: 'review',
  merging: 'merging',
  done: null,
  closed: null,
  left: null
} as const satisfies Record<Phase, FlowGroup | null>;

/** The phases that end a ticket's stays without starting one; only `done` counts as a finished ticket */
const ENDS = ['done', 'closed', 'left'] as const satisfies readonly Phase[];
const ends = (phase: Phase): boolean => ENDS.some((p) => p === phase);

// The reasons in the order ties keep
const REASONS = [
  'plan',
  'attended',
  'rerun',
  'identity',
  'conflict',
  'question',
  'other'
] as const satisfies readonly WaitReason[];

/** A plan waiting on you this long is worth a nudge, in hours */
export const PLAN_WAIT_HOURS = 2;
/** Plans are only nagged about between these hours, Stockholm time */
export const DAY_START_HOUR = 7;
export const DAY_END_HOUR = 22;
/** Waits to rerun this many times in a week make an infra finding */
export const RERUN_MIN = 3;
/** Open attended waits that make a session worth starting */
export const ATTENDED_MIN = 2;
/** This week's median lead time must exceed the four weeks' by this factor and by this many hours */
export const SLOWER_FACTOR = 1.5;
export const SLOWER_MIN_HOURS = 1;
const TREND_WEEKS = 5;
const MONTH_DAYS = 28;

/** A span of time, in epoch milliseconds */
export type Span = { start: number; end: number };

/** A segment with its times parsed; an open segment ends at `now` */
type Stay = Span & {
  ticket: string;
  phase: Phase;
  group: FlowGroup | null;
  open: boolean;
};

// Stockholm time, from the platform's time zone data

const zoneFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: STOCKHOLM,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric'
});

type Wall = { y: number; m: number; d: number; h: number; weekday: number };

/** The wall clock in Stockholm at an instant; `weekday` counts from Monday = 0 */
const wall = (t: number): Wall & { offset: number } => {
  const p = Object.fromEntries(
    zoneFormat.formatToParts(t).map((x) => [x.type, Number(x.value)])
  );
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second
  );
  return {
    y: p.year,
    m: p.month,
    d: p.day,
    h: p.hour,
    weekday: (new Date(asUtc).getUTCDay() + 6) % 7,
    offset: asUtc - Math.floor(t / 1000) * 1000
  };
};

/** The instant a Stockholm wall clock reads `hour:00` on a date; days past the month roll over */
const at = (y: number, m: number, d: number, hour: number): number => {
  const guess = Date.UTC(y, m - 1, d, hour);
  return guess - wall(guess - wall(guess).offset).offset;
};

/** The hour of day in Stockholm, 0 to 23 */
export const stockholmHour = (t: number): number => wall(t).h;

/** Midnight at the start of the Stockholm day `back` days before the one holding `t` */
export const dayStart = (t: number, back = 0): number => {
  const w = wall(t);
  return at(w.y, w.m, w.d - back, 0);
};

/** Monday 00:00 Stockholm of the week holding `t`, `back` weeks earlier */
const weekStart = (t: number, back = 0): number => {
  const w = wall(t);
  return at(w.y, w.m, w.d - w.weekday - 7 * back, 0);
};

// Numbers

const hours = (ms: number): number => ms / HOUR_MS;

/** The middle value, the mean of the two middle ones when even; null for none */
export const median = (values: readonly number[]): number | null => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** The value 90% of the others do not exceed, by nearest rank; null for none */
export const p90 = (values: readonly number[]): number | null => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.ceil(s.length * 0.9) - 1];
};

export const sum = (values: readonly number[]): number =>
  values.reduce((a, b) => a + b, 0);

/** The part of a span inside another, or null when none of it is */
const clip = (s: Span, w: Span): Span | null => {
  const start = Math.max(s.start, w.start);
  const end = Math.min(s.end, w.end);
  return end > start ? { start, end } : null;
};

/** The spans merged where they overlap or touch, in order */
export const union = (spans: readonly Span[]): Span[] => {
  const merged: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
};

const distinct = (values: readonly string[]): string[] => [...new Set(values)];

const byTicket = <T extends { ticket: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.ticket, [...(map.get(r.ticket) ?? []), r]);
  return map;
};

const stays = (rows: readonly FlowSegmentRow[], now: number): Stay[] =>
  rows.map((r) => ({
    ticket: r.ticket,
    phase: r.phase,
    group: GROUP_OF[r.phase],
    start: Date.parse(r.started_at),
    end: r.ended_at ? Date.parse(r.ended_at) : now,
    open: r.ended_at === null
  }));

const lastDays = (now: Date, days = 7): Span => ({
  start: now.getTime() - days * DAY_MS,
  end: now.getTime()
});

const inside = (t: number, w: Span): boolean => t >= w.start && t <= w.end;

/** The part of a span that falls between 07:00 and 22:00 Stockholm time */
const daytimeMs = (s: Span): number => {
  const first = wall(s.start);
  let total = 0;
  for (let k = 0; at(first.y, first.m, first.d + k, 0) < s.end; k++) {
    const day = clip(s, {
      start: at(first.y, first.m, first.d + k, DAY_START_HOUR),
      end: at(first.y, first.m, first.d + k, DAY_END_HOUR)
    });
    if (day) total += day.end - day.start;
  }
  return total;
};

// The inputs the page fetches, parsed once

export type FlowInput = {
  segments: readonly FlowSegmentRow[];
  waits: readonly FlowWaitRow[];
  sessions: readonly SessionRow[];
};

type Wait = Span & { ticket: string; reason: WaitReason; open: boolean };

const waitsOf = (rows: readonly FlowWaitRow[], now: number): Wait[] =>
  rows.map((r) => ({
    ticket: r.ticket,
    reason: r.reason,
    start: Date.parse(r.started_at),
    end: r.ended_at ? Date.parse(r.ended_at) : now,
    open: r.ended_at === null
  }));

// Lead time and pickup

/** Lead time in ms, ready → Done, of each ticket with a `done` stay starting in the window; one per ticket. A reopened ticket counts from its first ready stay after the stay that ended it before */
const leadTimes = (all: readonly Stay[], w: Span): Map<string, number> => {
  const lead = new Map<string, number>();
  for (const [ticket, rows] of byTicket(all)) {
    const done = rows
      .filter((s) => s.phase === 'done' && inside(s.start, w))
      .sort((a, b) => a.start - b.start)[0];
    if (!done) continue;
    const ended = rows
      .filter((s) => ends(s.phase) && s.start < done.start)
      .map((s) => s.start);
    const since = ended.length ? Math.max(...ended) : -Infinity;
    const before = rows.filter((s) => s.start <= done.start && s.start > since);
    const ready = before.filter(
      (s) => s.phase === 'queued' || s.phase === 'planned'
    );
    const from = Math.min(
      ...(ready.length ? ready : before).map((s) => s.start)
    );
    lead.set(ticket, done.start - from);
  }
  return lead;
};

/** `queued` or `planned` stays that a `working` one directly follows, for pickups that happened in the window */
const pickups = (all: readonly Stay[], w: Span): number[] => {
  const waits: number[] = [];
  for (const rows of byTicket(all).values()) {
    const sorted = [...rows].sort((a, b) => a.start - b.start);
    sorted.forEach((s, i) => {
      const next = sorted[i + 1];
      if (s.phase !== 'queued' && s.phase !== 'planned') return;
      if (next?.phase === 'working' && inside(next.start, w))
        waits.push(next.start - s.start);
    });
  }
  return waits;
};

// The summary

export type FlowSummary = {
  /** Distinct tickets that reached Done in the window */
  done: number;
  /** Median ready → Done in ms; null without a done ticket */
  leadMs: number | null;
  /** Median wait for a run in ms; null without a pickup */
  pickupMs: number | null;
  /** Share of the window the NUC had an implement session, 0 to 1 */
  busy: number;
  /** Share of the window with an attended session, 0 to 1 */
  attended: number;
};

/** The sessions of one kind as spans; one without a start time is skipped */
const sessionSpans = (
  sessions: readonly SessionRow[],
  kind: 'implement' | 'attended'
): (Span & { host: string; ticket: string | null })[] =>
  sessions.flatMap((s) =>
    s.kind === kind && s.started_at
      ? [
          {
            start: Date.parse(s.started_at),
            end: Date.parse(s.last_seen),
            host: s.host,
            ticket: s.ticket
          }
        ]
      : []
  );

export const flowSummary = (input: FlowInput, now: Date): FlowSummary => {
  const w = lastDays(now);
  const all = stays(input.segments, now.getTime());
  const lead = leadTimes(all, w);
  const share = (kind: 'implement' | 'attended'): number =>
    sum(
      union(
        sessionSpans(input.sessions, kind).flatMap((s) => clip(s, w) ?? [])
      ).map((s) => s.end - s.start)
    ) /
    (w.end - w.start);
  return {
    done: lead.size,
    leadMs: median([...lead.values()]),
    pickupMs: median(pickups(all, w)),
    busy: share('implement'),
    attended: share('attended')
  };
};

// Hours per phase group

export type FlowHours = { group: FlowGroup; hours: number; share: number };

/** Time spent in each group inside the window, `done` aside, with each group's share of the total */
export const phaseHours = (
  segments: readonly FlowSegmentRow[],
  now: Date
): FlowHours[] => {
  const w = lastDays(now);
  const spent = GROUPS.map((group) => ({
    group,
    hours: hours(
      sum(
        stays(segments, now.getTime())
          .filter((s) => s.group === group)
          .map((s) => {
            const c = clip(s, w);
            return c ? c.end - c.start : 0;
          })
      )
    )
  }));
  const total = sum(spent.map((s) => s.hours));
  return spent.map((s) => ({ ...s, share: total ? s.hours / total : 0 }));
};

// How long stays last

export type FlowStays = {
  group: FlowGroup;
  /** Stays that ended in the window */
  count: number;
  medianMs: number | null;
  /** The slowest 10% start here */
  p90Ms: number | null;
};

/** The durations of stays in a group that ended in a window */
const endedDurations = (
  all: readonly Stay[],
  group: FlowGroup,
  w: Span
): number[] =>
  all
    .filter((s) => s.group === group && !s.open && inside(s.end, w))
    .map((s) => s.end - s.start);

export const stayTable = (
  segments: readonly FlowSegmentRow[],
  now: Date
): FlowStays[] => {
  const w = lastDays(now);
  const all = stays(segments, now.getTime());
  return GROUPS.map((group) => {
    const d = endedDurations(all, group, w);
    return { group, count: d.length, medianMs: median(d), p90Ms: p90(d) };
  });
};

// Why tickets wait on you

export type FlowReason = {
  reason: WaitReason;
  hours: number;
  count: number;
  medianMs: number;
};

/** Waits overlapping the window by reason, the one that cost most hours first */
export const waitReasons = (
  waits: readonly FlowWaitRow[],
  now: Date
): FlowReason[] => {
  const w = lastDays(now);
  const inWindow = waitsOf(waits, now.getTime()).flatMap((x) => {
    const c = clip(x, w);
    return c ? [{ ...x, clipped: c.end - c.start }] : [];
  });
  return REASONS.flatMap((reason) => {
    const rows = inWindow.filter((x) => x.reason === reason);
    const m = median(rows.map((x) => x.end - x.start));
    return m === null
      ? []
      : [
          {
            reason,
            hours: hours(sum(rows.map((x) => x.clipped))),
            count: rows.length,
            medianMs: m
          }
        ];
  }).sort((a, b) => b.hours - a.hours);
};

// The weeks

export type FlowWeek = {
  /** Monday 00:00 Stockholm */
  start: number;
  done: number;
  leadMs: number | null;
};

/** The last five weeks, oldest first, the one holding `now` last (partial) */
export const weeklyTrend = (
  segments: readonly FlowSegmentRow[],
  now: Date
): FlowWeek[] => {
  const all = stays(segments, now.getTime());
  return Array.from({ length: TREND_WEEKS }, (_, i) => {
    const back = TREND_WEEKS - 1 - i;
    const start = weekStart(now.getTime(), back);
    // The week ends where the next begins; one millisecond less keeps a start on the boundary out
    const end = weekStart(now.getTime(), back - 1) - 1;
    const lead = leadTimes(all, { start, end });
    return { start, done: lead.size, leadMs: median([...lead.values()]) };
  });
};

// The timeline

export type FlowBar = Span & { group: FlowGroup; open: boolean };

export type FlowRow = {
  ticket: string;
  /** Segments inside the window, clipped to it; `done` is not a bar but the `done` marker */
  bars: FlowBar[];
  /** When the ticket reached Done inside the window */
  done: number | null;
  /** The newest thing that happened to the ticket, for the order */
  last: number;
};

/** Tickets with a segment in the window, the last 7 days unless given one, the newest activity first */
export const timelineRows = (
  segments: readonly FlowSegmentRow[],
  now: Date,
  w: Span = lastDays(now)
): FlowRow[] => {
  const rows: FlowRow[] = [];
  for (const [ticket, own] of byTicket(stays(segments, now.getTime()))) {
    const bars = own
      .sort((a, b) => a.start - b.start)
      .flatMap((s) => {
        const c = clip(s, w);
        return s.group && c
          ? [{ ...c, group: s.group, open: s.open && c.end === w.end }]
          : [];
      });
    const doneAt = own.find((s) => s.phase === 'done' && inside(s.start, w));
    if (!bars.length && !doneAt) continue;
    rows.push({
      ticket,
      bars,
      done: doneAt?.start ?? null,
      last: Math.max(...own.map((s) => (ends(s.phase) ? s.start : s.end)))
    });
  }
  return rows.sort(
    (a, b) => b.last - a.last || a.ticket.localeCompare(b.ticket)
  );
};

export type FlowLane = Span & { host: string; ticket: string | null };

export type FlowLanes = { nuc: FlowLane[]; attended: FlowLane[] };

/** Where sessions ran in the window: the NUC's implement runs and the attended sessions, clipped */
export const sessionLanes = (
  sessions: readonly SessionRow[],
  now: Date
): FlowLanes => {
  const w = lastDays(now);
  const lane = (kind: 'implement' | 'attended') =>
    sessionSpans(sessions, kind)
      .flatMap((s) => {
        const c = clip(s, w);
        return c ? [{ ...s, ...c }] : [];
      })
      .sort((a, b) => a.start - b.start);
  return { nuc: lane('implement'), attended: lane('attended') };
};

/** The Stockholm days from the one before the window's first to the one holding its end, as the instant each starts and its date */
export const daysIn = (
  w: Span
): { start: number; y: number; m: number; d: number }[] => {
  const first = wall(dayStart(w.start, 1) + 12 * HOUR_MS);
  const days: { start: number; y: number; m: number; d: number }[] = [];
  for (let k = 0; ; k++) {
    const start = at(first.y, first.m, first.d + k, 0);
    if (start > w.end) break;
    days.push({ start, y: first.y, m: first.m, d: first.d + k });
  }
  return days;
};

/** The nights, 22:00 to 07:00 Stockholm time, inside the window, clipped, in order */
export const nightBandsIn = (w: Span): Span[] =>
  daysIn(w).flatMap((day) => {
    const c = clip(
      {
        start: at(day.y, day.m, day.d, DAY_END_HOUR),
        end: at(day.y, day.m, day.d + 1, DAY_START_HOUR)
      },
      w
    );
    return c ? [c] : [];
  });

/** The nights of the last 7 days */
export const nightBands = (now: Date): Span[] => nightBandsIn(lastDays(now));

/** The instant a Stockholm wall clock reads `hour:00` on a date, or null when the clock skips that hour */
export const stockholmAt = (
  y: number,
  m: number,
  d: number,
  hour: number
): number | null => {
  const t = at(y, m, d, hour);
  return wall(t).h === hour ? t : null;
};

// What the numbers ask of you

export const FLOW_RULES = ['plans', 'attended', 'rerun', 'slower'] as const;
export type FlowRule = (typeof FLOW_RULES)[number];

export type FlowFinding = {
  /** `flow-<rule>:flow:<8 hex>`, the same while the same tickets stand */
  id: string;
  rule: FlowRule;
  title: string;
  /** What to do */
  fix: string;
  why: string;
  /** The tickets the finding is built on, sorted */
  tickets: string[];
};

const finding = (
  rule: FlowRule,
  title: string,
  fix: string,
  why: string,
  evidence: readonly string[],
  // What the id stands for: the tickets, unless the finding holds for something else
  key?: string
): FlowFinding => {
  const tickets = distinct(evidence).sort();
  return {
    id: findingId(`flow-${rule}`, 'flow', key ?? tickets.join(',')),
    rule,
    title,
    fix,
    why,
    tickets
  };
};

const hoursText = (ms: number): string => `${hours(ms).toFixed(1)} h`;

/** The group whose median stay grew most from the month to the week, or null when none grew */
const slowestGrowth = (
  all: readonly Stay[],
  week: Span,
  month: Span
): FlowGroup | null => {
  let best: { group: FlowGroup; grew: number } | null = null;
  for (const group of GROUPS) {
    const now = median(endedDurations(all, group, week));
    const before = median(endedDurations(all, group, month));
    if (now === null || before === null || now <= before) continue;
    if (!best || now - before > best.grew) best = { group, grew: now - before };
  }
  return best?.group ?? null;
};

export const flowFindings = (input: FlowInput, now: Date): FlowFinding[] => {
  const t = now.getTime();
  const out: FlowFinding[] = [];
  const waits = waitsOf(input.waits, t);

  const plans = waits.filter(
    (x) =>
      x.open &&
      x.reason === 'plan' &&
      daytimeMs({ start: x.start, end: t }) > PLAN_WAIT_HOURS * HOUR_MS
  );
  const hour = stockholmHour(t);
  if (plans.length && hour >= DAY_START_HOUR && hour < DAY_END_HOUR) {
    const n = distinct(plans.map((x) => x.ticket)).length;
    out.push(
      finding(
        'plans',
        n === 1 ? '1 plan waits on you' : `${n} plans wait on you`,
        'Read the plans and approve or answer them',
        `Plans have waited over ${PLAN_WAIT_HOURS} h in daytime, and each one holds a ticket back`,
        plans.map((x) => x.ticket)
      )
    );
  }

  const attended = waits.filter((x) => x.open && x.reason === 'attended');
  if (attended.length >= ATTENDED_MIN) {
    const tickets = distinct(attended.map((x) => x.ticket));
    out.push(
      finding(
        'attended',
        `Start one attended session to clear ${tickets.length} tickets`,
        'Start an attended session and take them in one sitting',
        'These tickets need you in a session, and one session can take them together',
        tickets
      )
    );
  }

  const week = lastDays(now);
  const reruns = waits.filter(
    (x) => x.reason === 'rerun' && inside(x.start, week)
  );
  if (reruns.length >= RERUN_MIN) {
    out.push(
      finding(
        'rerun',
        `${reruns.length} reruns this week`,
        'Look for what keeps failing and fix it at the source',
        `Flaky infrastructure has cost ${hoursText(sum(reruns.map((x) => x.end - x.start)))} of waiting in 7 days`,
        reruns.map((x) => x.ticket)
      )
    );
  }

  const all = stays(input.segments, t);
  const month = lastDays(now, MONTH_DAYS);
  const weekLead = leadTimes(all, week);
  const weekMedian = median([...weekLead.values()]);
  const monthMedian = median([...leadTimes(all, month).values()]);
  if (
    weekMedian !== null &&
    monthMedian !== null &&
    weekMedian > SLOWER_FACTOR * monthMedian &&
    weekMedian - monthMedian >= SLOWER_MIN_HOURS * HOUR_MS
  ) {
    const group = slowestGrowth(all, week, month);
    out.push(
      finding(
        'slower',
        'Tickets take longer to reach Done',
        group
          ? `Look at the ${group} phase, its stays grew most`
          : 'Look at what the slow tickets waited for',
        `The median lead time is ${hoursText(weekMedian)} this week against ${hoursText(monthMedian)} over four weeks`,
        [...weekLead.keys()],
        // One finding per week, so a dismissal holds until the next Monday
        `week:${weekStart(t)}`
      )
    );
  }

  return out;
};

// All of it

export type FlowView = {
  summary: FlowSummary;
  hours: FlowHours[];
  stays: FlowStays[];
  reasons: FlowReason[];
  weeks: FlowWeek[];
  rows: FlowRow[];
  lanes: FlowLanes;
  nights: Span[];
  findings: FlowFinding[];
};

export const flowView = (input: FlowInput, now: Date): FlowView => ({
  summary: flowSummary(input, now),
  hours: phaseHours(input.segments, now),
  stays: stayTable(input.segments, now),
  reasons: waitReasons(input.waits, now),
  weeks: weeklyTrend(input.segments, now),
  rows: timelineRows(input.segments, now),
  lanes: sessionLanes(input.sessions, now),
  nights: nightBands(now),
  findings: flowFindings(input, now)
});
