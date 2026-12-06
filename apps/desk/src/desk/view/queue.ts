import { waitName } from '../constants';
import { type Model, agentState } from '../model';
import type { Detail, QueueTab } from '../state';
import type { PrRef } from '../types';

import { type NeedsKind, type NeedsRow, needsRowsOf } from './overview';
import { type PrTone, livePr, prPillData, prTone } from './pr';
import type { WaitRow } from './waiting';

// The Queue page's tables: one row per ticket for each tab, from the model the sheets read, in the agent's order. Pure.

export type StatusTone = 'ok' | 'warn' | 'bad' | 'info' | 'review' | 'muted';

export type QueueRow = {
  ticket: string;
  title: string;
  status: { label: string; tone: StatusTone };
  pr: { number: PrRef; tone: PrTone } | null;
  /** The host that watches the ticket's PR */
  host: string | null;
  /** Since the ticket's last change, in ms; null when it is not known */
  ageMs: number | null;
  /** What the row is, where the tab mixes kinds: the wait of a Needs you row, the agent state of an open ticket */
  kind?: string;
  /** The row of a Needs you tab, with the button it offers */
  needs?: NeedsRow;
};

/** The text of a Needs you row's kind */
export const NEEDS_KIND_TEXT: Record<NeedsKind, string> = {
  review: 'Review',
  plan: 'Plan',
  question: 'Question',
  idea: 'Idea',
  request: 'Request',
  'hand-offs': 'Hand-offs',
  label: 'Label',
  approved: 'Approved',
  gap: 'Gap',
  cleanup: 'Cleanup'
};

const NEEDS_TONE: Record<NeedsKind, StatusTone> = {
  review: 'review',
  plan: 'info',
  question: 'warn',
  idea: 'warn',
  request: 'warn',
  'hand-offs': 'warn',
  label: 'muted',
  approved: 'muted',
  gap: 'muted',
  cleanup: 'muted'
};

const PR_STATUS_TONE: Record<PrTone, StatusTone> = {
  wait: 'warn',
  ok: 'ok',
  bad: 'bad',
  neutral: 'muted'
};

/** The tone of a Linear status by its name; the others read plain */
export const statusTone = (status: string): StatusTone => {
  switch (status.toLowerCase()) {
    case 'in progress':
      return 'info';
    case 'in review':
      return 'review';
    case 'done':
      return 'ok';
    case 'triage':
      return 'warn';
    default:
      return 'muted';
  }
};

/** Why a ticket is next, by the same grouping the Up next sheet colours its rows by */
const reasonTone = (reason: string | undefined): StatusTone => {
  switch (reason) {
    case 'ready':
      return 'ok';
    case 'answered':
      return 'warn';
    case 'review feedback':
    case 'conflicts with main':
    case 'merge queue failed':
    case 'merged comment':
    case 'merge checks':
      return 'review';
    default:
      return 'info';
  }
};

const ageOf = (at: string | null, now: Date): number | null => {
  const ms = at === null ? NaN : Date.parse(at);
  return Number.isNaN(ms) ? null : Math.max(0, now.getTime() - ms);
};

type Ctx = {
  m: Model;
  details: ReadonlyMap<string, Detail>;
  now: Date;
};

/** The row of a ticket by its id, with the parts every tab shares */
const base = (
  { m, details, now }: Ctx,
  ticket: string,
  x: { pr?: PrRef | null } = {}
): Pick<QueueRow, 'ticket' | 'title' | 'pr' | 'host' | 'ageMs'> => {
  const i = m.get(ticket);
  const { n, live } = livePr(m, details, { ticket, pr: x.pr });
  return {
    ticket,
    title: i.title,
    pr:
      n === null
        ? null
        : { number: n, tone: live ? prTone(live.state) : 'neutral' },
    host: m.watch.get(ticket)?.host ?? null,
    ageMs: ageOf(i.updatedAt, now)
  };
};

/** A Needs you row: its wait is the status, and it keeps the row for the button it offers */
const needsRowOf = (ctx: Ctx, r: NeedsRow): QueueRow => {
  const b = base(ctx, r.ticket, r);
  return {
    ...b,
    title: r.title || b.title,
    status: { label: NEEDS_KIND_TEXT[r.kind], tone: NEEDS_TONE[r.kind] },
    ageMs: r.ageMs ?? b.ageMs,
    kind: r.kind,
    needs: r
  };
};

/** The rows of a tab, in the order its sheet lists them; none for the tree, which draws itself. `waits` are the wait rows already worked out */
export const queueRows = (
  tab: QueueTab,
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date,
  waits: readonly WaitRow[]
): QueueRow[] => {
  const ctx: Ctx = { m, details, now };
  switch (tab) {
    case 'needs':
      return m.runs
        ? needsRowsOf(waits)
            .filter((r) => !r.snoozed)
            .map((r) => needsRowOf(ctx, r))
        : [];
    case 'next': {
      const next = m.next.map((x): QueueRow => ({
        ...base(ctx, x.ticket),
        status: { label: x.reason ?? 'queued', tone: reasonTone(x.reason) }
      }));
      const parked = m.parked.map((p): QueueRow => ({
        ...base(ctx, p.ticket, p),
        status: { label: waitName(p.wait) || p.wait || 'parked', tone: 'info' },
        kind: 'parked'
      }));
      return [...next, ...parked];
    }
    case 'flight':
      return m.prs.map((x): QueueRow => {
        const pill = prPillData(m, details, x, now);
        return {
          ...base(ctx, x.ticket, x),
          status: { label: pill.text, tone: PR_STATUS_TONE[pill.tone] }
        };
      });
    case 'handoffs':
      return m.handoffs.map((x): QueueRow => {
        const i = m.get(x.ticket);
        return {
          ...base(ctx, x.ticket, x),
          // A merged ticket the lists no longer hold has no status
          status: i.status
            ? { label: i.status, tone: statusTone(i.status) }
            : { label: 'Merged', tone: 'ok' },
          kind: 'hand-offs'
        };
      });
    case 'all':
      return m.all.map((i): QueueRow => {
        const agent = agentState(i);
        return {
          ...base(ctx, i.id),
          status: { label: i.status, tone: statusTone(i.status) },
          ...(agent ? { kind: agent } : {})
        };
      });
    case 'ideas':
      return [
        ...m.ideasPending.map((i): QueueRow => ({
          ...base(ctx, i.id),
          status: { label: 'Suggested', tone: 'warn' },
          kind: 'to decide'
        })),
        ...m.ideasAccepted.map((i): QueueRow => ({
          ...base(ctx, i.id),
          status: { label: agentState(i) ?? 'Accepted', tone: 'ok' },
          kind: 'accepted'
        })),
        ...m.ideasDiscarded.map((i): QueueRow => ({
          ...base(ctx, i.id),
          status: { label: 'Discarded', tone: 'muted' },
          kind: 'discarded'
        }))
      ];
    case 'tree':
      return [];
  }
};

/** What the filter row asks for: text in the id or title, a status label, a host; null for any */
export type RowFilter = {
  text: string;
  status: string | null;
  host: string | null;
};

export const NO_ROW_FILTER: RowFilter = { text: '', status: null, host: null };

export const filterRows = (
  rows: readonly QueueRow[],
  { text, status, host }: RowFilter
): QueueRow[] => {
  const needle = text.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (needle === '' ||
        r.ticket.toLowerCase().includes(needle) ||
        r.title.toLowerCase().includes(needle)) &&
      (status === null || r.status.label === status) &&
      (host === null || r.host === host)
  );
};

const distinct = (values: readonly (string | null)[]): string[] => [
  ...new Set(values.filter((v): v is string => v !== null))
];

/** The status labels the rows carry, in the order they first appear */
export const statusOptions = (rows: readonly QueueRow[]): string[] =>
  distinct(rows.map((r) => r.status.label));

/** The hosts the rows carry, in the order they first appear */
export const hostOptions = (rows: readonly QueueRow[]): string[] =>
  distinct(rows.map((r) => r.host));

/** The tab strip's counts; the tree has none. Needs you leaves out an approved plan, which only waits on a blocker, and the ideas count the ones to decide */
export const queueCounts = (
  m: Model,
  waits: readonly WaitRow[]
): Record<QueueTab, number | null> => ({
  needs: m.runs
    ? needsRowsOf(waits).filter((r) => !r.snoozed && r.kind !== 'approved')
        .length
    : 0,
  next: m.next.length + m.parked.length,
  flight: m.prs.length,
  handoffs: m.handoffs.length,
  all: m.all.length,
  tree: null,
  ideas: m.ideasPending.length
});
