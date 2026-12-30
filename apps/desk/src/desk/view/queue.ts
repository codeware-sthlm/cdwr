import type { Issue } from '../../linear';
import { type AgentLabel, waitName } from '../constants';
import { NONE } from '../format';
import { type Model, agentState, parentChain } from '../model';
import type { Detail, QueueTab, TableTab } from '../state';
import type { PrRef, QueueWaitsFor } from '../types';

import { type NeedsKind, type NeedsRow, needsRowsOf } from './overview';
import { parkedPlain } from './parked';
import { type PrTone, livePr, prPillData, prTone } from './pr';
import { isLiveState } from './tree';
import { type WaitRow, countedRows } from './waiting';

// The Queue page's tables: one row per ticket for each tab, from the model the sheets read, in the agent's order. Pure.

export type StatusTone = 'ok' | 'warn' | 'bad' | 'info' | 'review' | 'muted';

/** Each Agent label as a word and a tone, for the ticket pane's labels and the phone's rows */
export const AGENT_BADGE: Readonly<
  Record<AgentLabel, { word: string; tone: StatusTone }>
> = {
  'agent:needs-input': { word: 'needs input', tone: 'warn' },
  'agent:review': { word: 'review', tone: 'review' },
  'agent:working': { word: 'working', tone: 'info' },
  'agent:planned': { word: 'planned', tone: 'muted' },
  'agent:ready': { word: 'ready', tone: 'ok' }
};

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
  /** On the table's group of the row */
  group?: TableGroup;
  /** On the table's Waits on text: the host a session runs on, or what the ticket waits for */
  waits?: string;
  /** On the table's parents of the ticket, nearest first; never empty when set */
  parents?: string[];
};

/** On the table's groups, in order */
export const TABLE_GROUPS = ['running', 'waiting', 'next'] as const;

export type TableGroup = (typeof TABLE_GROUPS)[number];

export const TABLE_GROUP_TEXT: Record<TableGroup, string> = {
  running: 'Running',
  waiting: 'Waiting',
  next: 'Next'
};

/** One ticket On the table, before the parts every tab shares are added */
type TableItem = {
  ticket: string;
  group: TableGroup;
  status: QueueRow['status'];
  waits: string;
  pr?: PrRef | null;
  /** The row's kind, `parked` for a parked wait */
  kind?: string;
  /** A running session's host and start, in place of the watch's host and the ticket's age */
  host?: string | null;
  since?: string | null;
};

/** Every ticket involved in something now, each once, in its first group: the live sessions, what waits on them or on Håkan, then the queue's pick-up order */
const tableItems = (m: Model, waits: readonly WaitRow[]): TableItem[] => {
  const running = m.liveSessions.flatMap((s): TableItem[] =>
    s.ticket
      ? [
          {
            ticket: s.ticket,
            group: 'running',
            status: { label: s.kind, tone: 'info' },
            waits: s.host ? `running on ${s.host}` : 'running',
            host: s.host,
            since: s.startedAt
          }
        ]
      : []
  );
  const parked = [...m.parked, ...m.prWaits.values()]
    .filter((p) => p.resolved !== true)
    .map((p): TableItem => ({
      ticket: p.ticket,
      group: 'waiting',
      status: { label: 'parked', tone: 'info' },
      waits: waitName(p.wait) || p.wait || NONE,
      pr: p.pr,
      kind: 'parked'
    }));
  // A resolved park is next: `m.next` lists one without an open PR, and the model kept one with a PR out of it
  const resolved = [...m.prWaits.values()]
    .filter((p) => p.resolved === true)
    .map((p): TableItem => ({
      ticket: p.ticket,
      group: 'next',
      status: { label: 'parked wait resolved', tone: 'info' },
      waits: NONE,
      pr: p.pr
    }));
  const reviews = (m.runs ? needsRowsOf(waits) : [])
    .filter((r) => r.kind === 'review' && !r.snoozed)
    .map((r): TableItem =>
      // What you did since the queue view leaves it with the agent, as the card says
      r.settled !== null
        ? {
            ticket: r.ticket,
            group: 'next',
            status: { label: r.settled, tone: 'info' },
            waits: NONE,
            pr: r.pr
          }
        : {
            ticket: r.ticket,
            group: 'waiting',
            status: { label: 'in review', tone: 'review' },
            waits: 'Håkan’s review',
            pr: r.pr
          }
    );
  const next = m.next.map((x): TableItem => ({
    ticket: x.ticket,
    group: 'next',
    status: { label: x.reason ?? 'queued', tone: reasonTone(x.reason) },
    waits: waitsText(x.waitsFor)
  }));
  const seen = new Set<string>();
  // A resolved park outranks the review its PR waits on, since the agent picks it up first; then the groups go in order
  return [...running, ...parked, ...resolved, ...reviews, ...next]
    .filter((x) => !seen.has(x.ticket) && !!seen.add(x.ticket))
    .sort(
      (a, b) => TABLE_GROUPS.indexOf(a.group) - TABLE_GROUPS.indexOf(b.group)
    );
};

type PrItem =
  | { review: Model['prs'][number]; parked: null }
  | { review: null; parked: Model['parked'][number] };

/** Open PRs: the slots the limit counts, the review PRs in merge order and then the parked working tickets */
const prItems = (m: Model) =>
  m.slots.flatMap((s): PrItem[] => {
    const review = m.prs.find((x) => x.ticket === s.ticket);
    if (review) return [{ review, parked: null }];
    const parked = m.parked.find((p) => p.ticket === s.ticket);
    return parked ? [{ review: null, parked }] : [];
  });

/** The text of a Needs you row's kind */
export const NEEDS_KIND_TEXT: Record<NeedsKind, string> = {
  review: 'Review',
  plan: 'Plan',
  question: 'Question',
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

/** What a next item waits for, in words */
export const waitsText = (w: QueueWaitsFor | null | undefined): string => {
  if (!w) return NONE;
  if (w.kind === 'session')
    return `after the session on ${w.host ?? 'another host'}${w.ticket ? ` (${w.ticket})` : ''} ends`;
  const last = w.tickets.at(-1);
  if (last === undefined) return 'after its blockers are done';
  if (w.tickets.length === 1) return `after ${last} is done`;
  return `after ${w.tickets.slice(0, -1).join(', ')} and ${last} are done`;
};

/** Why a ticket is next, grouped by the kind of work it is */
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

/** The Board's columns, in order */
export const BOARD_COLUMNS = [
  'ready',
  'planning',
  'implementing',
  'review',
  'input'
] as const;

export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export const BOARD_COLUMN_TEXT: Record<BoardColumn, string> = {
  ready: 'Ready',
  planning: 'Planning',
  implementing: 'Implementing',
  review: 'In review',
  input: 'Waits on Håkan'
};

/** The Board's column of an open ticket by its Agent label; a ready ticket with a live session on it is being planned. Null without an Agent label */
const boardColumnOf = (m: Model, i: Issue): BoardColumn | null => {
  switch (agentState(i)) {
    case 'ready':
      return m.liveSessions.some(
        (s) => s.ticket === i.id && isLiveState(s.state)
      )
        ? 'planning'
        : 'ready';
    case 'planned':
      return 'planning';
    case 'working':
      return 'implementing';
    case 'review':
      return 'review';
    case 'needs-input':
      return 'input';
    default:
      return null;
  }
};

/** The Board: a column per Agent state with a card per open ticket in it, in the order of All open */
export const boardColumns = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date
): { column: BoardColumn; title: string; rows: QueueRow[] }[] => {
  const ctx: Ctx = { m, details, now };
  const cards = m.all.flatMap((i): { column: BoardColumn; row: QueueRow }[] => {
    const column = boardColumnOf(m, i);
    if (column === null) return [];
    // A parked ticket keeps its card, with the wait as its status, also when the wait is on its open PR and it is in review
    const parked =
      column === 'implementing' || column === 'review'
        ? (m.parked.find((p) => p.ticket === i.id) ?? m.prWaits.get(i.id))
        : undefined;
    return [
      {
        column,
        row: parked
          ? {
              ...base(ctx, i.id, parked),
              status: { label: parkedPlain(parked), tone: 'info' },
              kind: 'parked'
            }
          : {
              ...base(ctx, i.id),
              status: { label: i.status, tone: statusTone(i.status) }
            }
      }
    ];
  });
  return BOARD_COLUMNS.map((column) => ({
    column,
    title: BOARD_COLUMN_TEXT[column],
    rows: cards.filter((c) => c.column === column).map((c) => c.row)
  }));
};

/** The rows of a tab, in the queue's order. `waits` are the wait rows already worked out */
export const queueRows = (
  tab: TableTab,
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
    case 'table':
      return tableItems(m, waits).map((x): QueueRow => {
        const b = base(ctx, x.ticket, { pr: x.pr });
        const parents = parentChain(m.parentOf, x.ticket);
        return {
          ...b,
          ...(x.group === 'running'
            ? { host: x.host ?? null, ageMs: ageOf(x.since ?? null, now) }
            : {}),
          status: x.status,
          ...(x.kind ? { kind: x.kind } : {}),
          group: x.group,
          waits: x.waits,
          ...(parents.length ? { parents } : {})
        };
      });
    case 'prs':
      return prItems(m).map(({ review, parked }): QueueRow => {
        if (review) {
          const pill = prPillData(m, details, review, now);
          return {
            ...base(ctx, review.ticket, review),
            status: { label: pill.text, tone: PR_STATUS_TONE[pill.tone] }
          };
        }
        return {
          ...base(ctx, parked.ticket, parked),
          status: { label: parkedPlain(parked), tone: 'info' },
          kind: 'parked'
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
  }
};

/** What the filter row asks for: text in the id, a parent's id or the title, a status label, a host; null for any */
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
        r.parents?.some((p) => p.toLowerCase().includes(needle)) ||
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

/** The tab strip's counts. Needs you leaves out an approved plan, which only waits on a blocker. Not ready counts the deck, which the page holds */
export const queueCounts = (
  m: Model,
  waits: readonly WaitRow[]
): Record<Exclude<QueueTab, 'not-ready'>, number | null> => ({
  needs: m.runs ? countedRows(needsRowsOf(waits)).length : 0,
  table: tableItems(m, waits).length,
  board: m.all.filter((i) => boardColumnOf(m, i) !== null).length,
  prs: prItems(m).length,
  handoffs: m.handoffs.length,
  all: m.all.length
});
