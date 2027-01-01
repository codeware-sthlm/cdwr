import { WINDOW_DAYS } from '../../supabase';
import type { UsagePayload } from '../../supabase';
import {
  HOST_DISK_FREE_MIN,
  HOST_LOAD_PER_CORE_MAX,
  HOST_MEM_USED_MAX
} from '../constants';
import type { Model, Run } from '../model';
import { isLimited, isProblem } from '../model';
import type { Detail } from '../state';
import type { PlanStep } from '../types';

import { isTicketId } from './ids';
import type { StatusTone } from './queue';

// The Agent page's rows and panes: the runs and the hosts, from what the desk already holds. Pure.

/** A run of the Runs tab; `id` is its start time, since the runs payload carries no id */
export type RunRow = {
  id: string;
  when: string;
  outcome: string;
  tone: StatusTone;
  /** The ticket the run worked on; null for a run on none */
  ticket: string | null;
  detail: string;
  startedAt: number | null;
  /** Null while the run is open */
  finishedAt: number | null;
  /** Null while the run is open, or when a time does not parse */
  durationMs: number | null;
  /** What the run cost in USD, as its detail records it; null when it records none */
  costUsd: number | null;
  /** The turns the run took, as its detail records them; null when it records none or a `?` */
  turns: number | null;
};

/** `implement.sh` appends ` · $<cost> in <turns> turns` to a run's detail, `?` or nothing for an unknown count; a log path may follow, and model text may precede, so the last one counts */
const COST_IN_DETAIL = /\s·\s\$(\d+(?:\.\d+)?)(?: in (\d*|\?) turns)?/g;

/** A run stopped by its cap writes `stopped at the $<cap> budget` and no cost; it spent its cap */
const CAP_IN_DETAIL = /stopped at the \$(\d+(?:\.\d+)?) budget/;

const costOf = (detail: string): Pick<RunRow, 'costUsd' | 'turns'> => {
  const last = [...detail.matchAll(COST_IN_DETAIL)].at(-1);
  if (last) {
    // Zero turns is chat's fallback; a real run has at least one
    const turns = Number(last[2]);
    return {
      costUsd: Number(last[1]),
      turns: Number.isInteger(turns) && turns > 0 ? turns : null
    };
  }
  const cap = CAP_IN_DETAIL.exec(detail);
  return { costUsd: cap ? Number(cap[1]) : null, turns: null };
};

const time = (iso: string | null): number | null => {
  if (iso === null) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** A failed outcome is red, a run that hit the plan's limit amber, the rest green */
export const runTone = (outcome: string): StatusTone =>
  isProblem(outcome) ? 'bad' : isLimited(outcome) ? 'warn' : 'ok';

export const runRow = (r: Run): RunRow => {
  const startedAt = time(r.started);
  const finishedAt = time(r.finished);
  return {
    id: r.started,
    when: r.when,
    outcome: r.outcome,
    tone: runTone(r.outcome),
    ticket: isTicketId(r.ticket) ? r.ticket : null,
    detail: r.detail,
    startedAt,
    finishedAt,
    durationMs:
      startedAt !== null && finishedAt !== null
        ? Math.max(0, finishedAt - startedAt)
        : null,
    ...costOf(r.detail)
  };
};

/** A run without a finish older than this died rather than runs, as the NUC's busy flag reads it */
const OPEN_MAX_MS = 24 * 60 * 60 * 1000;

/** Whether a run is still going: no finish, and started within the last day */
export const runOpen = (r: RunRow, now: Date): boolean =>
  r.finishedAt === null &&
  r.startedAt !== null &&
  now.getTime() - r.startedAt < OPEN_MAX_MS;

/** The runs that did something, newest first as the payload holds them */
export const runRows = (m: Model): RunRow[] => (m.runs?.rows ?? []).map(runRow);

/** The pane of a run: the run, its ticket's plan steps, and that ticket's spend */
export type RunPane = {
  run: RunRow;
  /** The plan steps of the run's ticket; null when the desk holds no steps for it */
  steps: PlanStep[] | null;
  /** What the run's ticket cost over the usage window, in USD; null without a ticket or a usage row */
  spend: number | null;
  /** The days that spend covers */
  spendDays: number | null;
  /** What the loaded runs of this run's ticket recorded, this one included, over the `days` the desk loads runs for; null without a ticket or when none records a cost */
  ticketCost: { total: number; runs: number; days: number } | null;
};

/** The pane of the run started at `id`; null when no run has that start */
export const runPane = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  usage: UsagePayload | null,
  id: string
): RunPane | null => {
  const raw = m.runs?.rows.find((r) => r.started === id);
  if (!raw) return null;
  const run = runRow(raw);
  const steps = run.ticket ? (details.get(run.ticket)?.stepList ?? null) : null;
  const cost = run.ticket
    ? usage?.tickets.find((t) => t.ticket === run.ticket)
    : undefined;
  const costed = run.ticket
    ? (m.runs?.rows ?? [])
        .filter((r) => r.ticket === run.ticket)
        .map(runRow)
        .filter((r) => r.costUsd !== null)
    : [];
  return {
    run,
    steps: steps?.length ? steps : null,
    spend: cost ? cost.total : null,
    spendDays: cost && usage ? usage.windowDays : null,
    ticketCost: costed.length
      ? {
          total: costed.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
          runs: costed.length,
          days: WINDOW_DAYS
        }
      : null
  };
};

/** A host the desk knows: the NUC from its samples, the Mac from its sessions */
export type HostRow = {
  id: string;
  kind: 'nuc' | 'mac';
  /** The state in a word: idle, busy, silent, bad, or the Mac's hand-back */
  state: string;
  tone: StatusTone;
  /** Minutes since its newest heartbeat or sample; null when unknown */
  ageMin: number | null;
  /** Shares of what the host has; null for the Mac, which sends no samples */
  cpu: number | null;
  memory: number | null;
  disk: number | null;
};

const nucRow = (m: Model): HostRow | null => {
  const n = m.nuc;
  if (!n) return null;
  const [state, tone]: [string, StatusTone] =
    n.verdict === 'stale'
      ? ['silent', 'muted']
      : n.verdict === 'bad'
        ? ['bad', 'bad']
        : n.busy
          ? ['busy', 'info']
          : ['idle', 'ok'];
  return {
    id: n.host,
    kind: 'nuc',
    state,
    tone,
    ageMin: n.ageMin,
    cpu: n.cpu,
    memory: n.memory,
    disk: n.disk
  };
};

const macRow = (m: Model): HostRow | null => {
  const h = m.handBack;
  if (!h.host) return null;
  return {
    id: h.host,
    kind: 'mac',
    state: h.state,
    tone: h.state === 'attended' ? 'review' : 'muted',
    ageMin: h.ageMin,
    cpu: null,
    memory: null,
    disk: null
  };
};

/** The NUC first, then the Mac; a host the desk has not seen is left out */
export const hostRows = (m: Model): HostRow[] =>
  [nucRow(m), macRow(m)].filter((r): r is HostRow => r !== null);

/** A figure of the host pane, with whether it is over the threshold the host verdict uses */
export type HostFigure = { label: string; share: number; over: boolean };

/** The pane of a host: its row and, for the NUC, its latest figures */
export type HostPane = {
  host: HostRow;
  figures: HostFigure[];
  /** Minutes between the NUC's samples; null for the Mac */
  intervalMin: number | null;
};

/** The pane of the host named `id`; null when the desk knows no such host */
export const hostPane = (m: Model, id: string): HostPane | null => {
  const host = hostRows(m).find((h) => h.id === id);
  if (!host) return null;
  // The same figures as the host's row and the Capacity bars, with the swap the row has no room for
  const n = host.kind === 'nuc' ? m.nuc : null;
  const swap = m.host?.figures.swap;
  const figures: HostFigure[] = n
    ? [
        { label: 'CPU', share: n.cpu, over: n.cpu > HOST_LOAD_PER_CORE_MAX },
        {
          label:
            n.memorySource === 'container' ? 'Memory (container)' : 'Memory',
          share: n.memory,
          over: n.memory > HOST_MEM_USED_MAX
        },
        ...(swap === undefined
          ? []
          : [
              {
                label: 'Swap',
                share: swap,
                over: m.host?.problems.includes('swap') ?? false
              }
            ]),
        { label: 'Disk', share: n.disk, over: n.disk > 1 - HOST_DISK_FREE_MIN }
      ]
    : [];
  return {
    host,
    figures,
    intervalMin: host.kind === 'nuc' ? (m.host?.intervalMin ?? null) : null
  };
};
