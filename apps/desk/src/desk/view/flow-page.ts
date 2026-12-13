import type { DismissalRow, SessionRow } from '../../supabase';
import { DAY_MS, NONE } from '../format';

import type {
  FlowBar,
  FlowFinding,
  FlowGroup,
  FlowRow,
  FlowRule,
  FlowView,
  FlowWaitRow,
  Span
} from './flow';

// What the Flow tab says and where it draws: wording, widgets, the timeline's geometry

const HOUR_MS = 36e5;
const MINUTE_MS = 6e4;

export const GROUP_NAME: Record<FlowGroup, string> = {
  queued: 'queued',
  working: 'agent working',
  waiting: 'waiting on you',
  review: 'in review',
  merging: 'ready to merge'
};

export const REASON_NAME: Record<FlowWaitRow['reason'], string> = {
  plan: 'plan approval',
  attended: 'attended-only step',
  rerun: 'rerun CI or deploy',
  identity: 'push identity',
  conflict: 'conflict',
  question: 'question',
  other: 'other'
};

/** A duration as `6 min` or `2.0 h`; a dash for none */
export const durationText = (ms: number | null): string => {
  if (ms === null) return NONE;
  if (ms < MINUTE_MS) return '< 1 min';
  if (ms < HOUR_MS) return `${Math.round(ms / MINUTE_MS)} min`;
  return `${(ms / HOUR_MS).toFixed(1)} h`;
};

/** Whole hours, `148 h` */
export const hoursText = (hours: number): string => `${Math.round(hours)} h`;

export const percentText = (share: number): string =>
  `${Math.round(share * 100)} %`;

/** The findings no dismissal names, in the order the rules produced them */
export const openFlowFindings = (
  findings: readonly FlowFinding[],
  dismissals: readonly Pick<DismissalRow, 'finding_id'>[] | null
): FlowFinding[] => {
  const dismissed = new Set((dismissals ?? []).map((d) => d.finding_id));
  return findings.filter((f) => !dismissed.has(f.id));
};

/** What a finding's one button does */
export type FindingAction =
  | { kind: 'needs'; label: string }
  | { kind: 'copy'; label: string; text: string }
  | { kind: 'hours'; label: string };

export const findingAction = (f: FlowFinding): FindingAction => {
  const by: Record<FlowRule, FindingAction> = {
    plans: { kind: 'needs', label: 'Open Needs you' },
    attended: {
      kind: 'copy',
      label: 'Copy command',
      text: `cdwr agent attend ${f.tickets[0] ?? ''}`.trim()
    },
    rerun: { kind: 'needs', label: 'Open the asks' },
    slower: { kind: 'hours', label: 'See where the hours go' }
  };
  return by[f.rule];
};

/** The length of the union of spans, in ms */
const covered = (spans: readonly Span[]): number => {
  let total = 0;
  let end = -Infinity;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const from = Math.max(s.start, end);
    if (s.end > from) total += s.end - from;
    end = Math.max(end, s.end);
  }
  return total;
};

export type FlowWidget = {
  id: 'done' | 'lead' | 'pickup' | 'busy';
  title: string;
  value: string;
  note: string;
  /** Amber only when the widget's rule finding is open */
  tone: 'ok' | 'warn';
};

/** The four widgets: green, and the lead time amber while the slower finding is open */
export const flowWidgets = (
  v: FlowView,
  open: readonly FlowFinding[]
): FlowWidget[] => {
  const slower = open.find((f) => f.rule === 'slower');
  const before = v.weeks.at(-2);
  const attended = covered(v.lanes.attended) / (7 * DAY_MS);
  return [
    {
      id: 'done',
      title: 'Done, 7 days',
      value: `${v.summary.done} ${v.summary.done === 1 ? 'ticket' : 'tickets'}`,
      note: before
        ? `${before.done} in the last full week`
        : 'tickets that reached Done',
      tone: 'ok'
    },
    {
      id: 'lead',
      title: 'Ready → Done',
      value: `${durationText(v.summary.leadMs)} median`,
      note: slower ? slower.why : 'from ready to Done, last 7 days',
      tone: slower ? 'warn' : 'ok'
    },
    {
      id: 'pickup',
      title: 'Pickup',
      value: `${durationText(v.summary.pickupMs)} median`,
      note: 'ready to an agent on it',
      tone: 'ok'
    },
    {
      id: 'busy',
      title: 'NUC busy',
      value: `${percentText(v.summary.busy)} of 7 days`,
      note: `attended sessions ${percentText(attended)}`,
      tone: 'ok'
    }
  ];
};

const ZONE = 'Europe/Stockholm';

const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE,
  weekday: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});
const dayName = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE,
  weekday: 'short',
  day: 'numeric'
});
const dateName = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE,
  day: 'numeric',
  month: 'short'
});
const hourOf = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE,
  hour: 'numeric',
  hourCycle: 'h23'
});

/** `Sat 12 21:00` in Stockholm time */
export const stockholmStamp = (t: number): string =>
  stamp.format(t).replace(',', '');

/** `9 Nov`, the date a week starts on */
export const weekLabel = (start: number): string => dateName.format(start);

/** The Stockholm midnights inside the window, with the day each opens: `Mon 7` */
export const dayMarks = (now: Date): { at: number; label: string }[] => {
  const end = now.getTime();
  const marks: { at: number; label: string }[] = [];
  // Hourly steps on the whole hour find each midnight whatever the zone's offset
  const first = Math.ceil((end - 7 * DAY_MS) / HOUR_MS) * HOUR_MS;
  for (let t = first; t <= end; t += HOUR_MS)
    if (Number(hourOf.format(t)) === 0)
      marks.push({ at: t, label: dayName.format(t) });
  return marks;
};

/** Where a time falls on a timeline `width` wide that ends at `now` and spans 7 days */
export const timeX = (t: number, now: Date, width: number): number =>
  ((t - (now.getTime() - 7 * DAY_MS)) / (7 * DAY_MS)) * width;

/** The rows the timeline shows: the newest `shown`, or all of them */
export const timelineShown = (
  rows: readonly FlowRow[],
  all: boolean,
  shown = 12
): FlowRow[] => (all ? [...rows] : rows.slice(0, shown));

/** What a bar is called in its tooltip: a waiting bar names the reason of the wait it holds */
export const barTitle = (
  ticket: string,
  bar: FlowBar,
  waits: readonly FlowWaitRow[]
): { title: string; detail: string | null } => {
  const reason =
    bar.group === 'waiting'
      ? waits.find(
          (w) =>
            w.ticket === ticket &&
            Date.parse(w.started_at) < bar.end &&
            (w.ended_at === null || Date.parse(w.ended_at) > bar.start)
        )?.reason
      : undefined;
  return {
    title: `${ticket} · ${GROUP_NAME[bar.group]}`,
    detail: reason ? REASON_NAME[reason] : null
  };
};

/** `Sat 12 21:00 → now, 25.5 h` or `Sat 12 21:00 → Sun 13 08:10, 1.2 h` */
export const spanText = (s: Span, open: boolean, now: Date): string =>
  `${stockholmStamp(s.start)} → ${open ? 'now' : stockholmStamp(s.end)}, ${durationText(Math.min(s.end, now.getTime()) - s.start)}`;

/** A session lane entry's title: the lane and its ticket */
export const laneTitle = (
  lane: 'nuc' | 'attended',
  s: Pick<SessionRow, 'ticket'>
): string =>
  `${lane === 'nuc' ? 'NUC' : 'Attended'}${s.ticket ? ` · ${s.ticket}` : ''}`;
