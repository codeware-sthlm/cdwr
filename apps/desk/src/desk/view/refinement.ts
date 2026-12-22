import {
  type IndexParts,
  PART_CAPS,
  PROJECT_POINTS,
  type RefineProposal,
  indexRowSchema,
  refineProposalSchema
} from '@codeware/shared/util/agent-review';

import type {
  DismissalRow,
  RefinementAcceptRow,
  RefinementPayload
} from '../../supabase';
import { LINEAR_ISSUE } from '../constants';
import type { RefineFilter, RefineProject } from '../state';

// What the Refinement page shares between its renderer and its actions: the ranked index of the
// open tickets, the newest run's proposals and where each stands. Nothing here touches the DOM.
// A row or proposal that does not parse is left out, so one bad row never costs the page.

/** The parts of a score, in the order the table and the pane draw them */
export const PART_KEYS = [
  'priority',
  'blocks',
  'impact',
  'project',
  'size'
] as const;

export type PartKey = (typeof PART_KEYS)[number];

export const PART_LABEL: Record<PartKey, string> = {
  priority: 'Priority',
  blocks: 'Blocks',
  impact: 'Impact',
  project: 'Project',
  size: 'Size'
};

/** A part's points against its cap; `share` is the filled part of its bar, 0 to 100 */
export type PartBar = {
  key: PartKey;
  label: string;
  points: number;
  cap: number;
  share: number;
  evidence: readonly string[];
};

/** The score against the one before the last run */
export type Change =
  { kind: 'new' } | { kind: 'same' } | { kind: 'up' | 'down'; by: number };

/** `accepted` is an accept from before the apply columns, with no state; `pending`, `applied` and `refused` follow what refine_pass does in Linear, and a rewrite or split goes on through `drafting` (a draft run drafts it) and `drafted` (the draft waits for his yes on the ticket) */
export type ProposalState =
  | 'open'
  | 'accepted'
  | 'pending'
  | 'drafting'
  | 'drafted'
  | 'applied'
  | 'refused'
  | 'dismissed';

export type ProposalView = RefineProposal & {
  state: ProposalState;
  /** Why refine_pass refused it; null in any other state */
  note: string | null;
  /** Accept is on offer: open, or an accept the SQL would take again (see `acceptsAgain`) */
  acceptable: boolean;
};

export type RefineRow = {
  ticket: string;
  title: string;
  /** Place in the whole index, by score; a filter never renumbers it */
  rank: number;
  score: number;
  change: Change;
  parts: readonly PartBar[];
  validity: IndexParts['validity'];
  /** The state of the ticket's Linear project, none without one */
  project: Exclude<RefineProject, 'all'>;
  /** False until a run read the ticket in depth: its judged parts are defaults */
  judged: boolean;
  /** The newest run's proposals on the ticket, whatever became of them */
  proposals: readonly ProposalView[];
  /** How many of them wait for an answer from him: open, and the accepts he can accept again */
  open: number;
  url: string;
};

export type RefineRun = {
  /** When the newest run was written, ISO */
  at: string;
  /** Tickets it read in depth */
  read: number;
  proposals: number;
};

export type RefineView = {
  /** The newest run; null before the first */
  run: RefineRun | null;
  /** The index ranked by score, whatever the filters say */
  all: readonly RefineRow[];
  /** What the filters leave of it, ranked */
  rows: readonly RefineRow[];
};

/** A project's state read from the points its part carries; a score that fits none reads as none */
const projectOf = (points: number): RefineRow['project'] =>
  points === PROJECT_POINTS.started
    ? 'started'
    : points === PROJECT_POINTS.other
      ? 'open'
      : 'none';

const changeOf = (score: number, previous: number | null): Change =>
  previous === null
    ? { kind: 'new' }
    : score === previous
      ? { kind: 'same' }
      : score > previous
        ? { kind: 'up', by: score - previous }
        : { kind: 'down', by: previous - score };

/** A part's bar; a cap of 0 draws an empty one */
const bar = (key: PartKey, parts: IndexParts): PartBar => {
  const part = parts[key];
  const cap = PART_CAPS[key];
  return {
    key,
    label: PART_LABEL[key],
    points: part.points,
    cap,
    share: cap > 0 ? Math.min(100, Math.max(0, (part.points / cap) * 100)) : 0,
    evidence: part.evidence
  };
};

/** The ticket number, so COD-9 ranks before COD-10 on a tie */
const numberOf = (ticket: string): number => Number(ticket.slice(4));

/** The proposals of the newest run that parse; the rest are left out */
export const proposalsOf = (
  latest: RefinementPayload['latest']
): RefineProposal[] =>
  latest !== null && Array.isArray(latest.proposals)
    ? latest.proposals.flatMap((p) => {
        const parsed = refineProposalSchema.safeParse(p);
        return parsed.success ? [parsed.data] : [];
      })
    : [];

type Accept = {
  at: number;
  state: ProposalState;
  note: string | null;
  /** Whether `desk_refine_accept` would take the accept again */
  again: boolean;
};

/** The host's DESK_STALE_SECS: a claim older than this lost its run */
const STALE_MS = 2 * 60 * 60 * 1000;

const staleSince = (iso: string, now: Date): boolean =>
  Date.parse(iso) < now.getTime() - STALE_MS;

/** The re-accept rules of `desk_refine_accept`: a rewrite or split accepted with no state, a refused one unless a split stopped halfway, a pending or drafting one whose claim is stale, and a drafted non-split whose apply claim is stale */
const acceptsAgain = (
  r: RefinementAcceptRow,
  state: ProposalState,
  now: Date
): boolean => {
  const note = r.note ?? '';
  // A rewrite or split accepted before drafts existed applied nothing: Accept drafts it now
  if (state === 'accepted')
    return r.action === 'rewrite' || r.action === 'split';
  if (state === 'refused') return !note.startsWith('Linear stopped after');
  if (state === 'pending' || state === 'drafting')
    return staleSince(r.claimed_at ?? r.at, now);
  return (
    state === 'drafted' &&
    note.startsWith('applying on ') &&
    r.claimed_at !== null &&
    r.action !== null &&
    r.action !== 'split' &&
    staleSince(r.claimed_at, now)
  );
};

/** Where a proposal stands: the later of its accept and its dismissal wins; a won accept reads as its own state, `accepted` when it applies nothing */
const stateOf = (
  id: string,
  accepted: ReadonlyMap<string, Accept>,
  dismissed: ReadonlyMap<string, number>
): { state: ProposalState; note: string | null; acceptable: boolean } => {
  const a = accepted.get(id);
  const d = dismissed.get(id);
  if (a !== undefined && (d === undefined || a.at >= d))
    return {
      state: a.state,
      note: a.state === 'refused' ? a.note : null,
      acceptable: a.again
    };
  return {
    state: d !== undefined ? 'dismissed' : 'open',
    note: null,
    acceptable: d === undefined
  };
};

const times = (rows: readonly { id: string; at: string }[]) =>
  new Map(rows.map((r) => [r.id, Date.parse(r.at)]));

/** An accept's state: pending, drafting, drafted, applied or refused as the NUC left it, else accepted */
const acceptState = (state: string | null): ProposalState =>
  state === 'pending' ||
  state === 'drafting' ||
  state === 'drafted' ||
  state === 'applied' ||
  state === 'refused'
    ? state
    : 'accepted';

/** The ranked index with the newest run's proposals on it and the filters applied; null before the data loads */
export const refinementView = (
  data: RefinementPayload | null,
  dismissals: readonly DismissalRow[] | null,
  filter: RefineFilter,
  now: Date
): RefineView | null => {
  if (data === null) return null;
  const accepted = new Map<string, Accept>(
    data.accepts.map((r) => {
      const state = acceptState(r.state ?? null);
      return [
        r.finding_id,
        {
          at: Date.parse(r.at),
          state,
          note: r.note ?? null,
          again: acceptsAgain(r, state, now)
        }
      ];
    })
  );
  const dismissed = times(
    (dismissals ?? []).map((r) => ({ id: r.finding_id, at: r.at }))
  );
  const proposals = proposalsOf(data.latest).map((p): ProposalView => ({
    ...p,
    ...stateOf(p.id, accepted, dismissed)
  }));
  const parsed = data.index.flatMap((row) => {
    const result = indexRowSchema.safeParse(row);
    return result.success ? [result.data] : [];
  });
  const all = parsed
    .sort(
      (a, b) => b.score - a.score || numberOf(a.ticket) - numberOf(b.ticket)
    )
    .map((row, i): RefineRow => {
      const own = proposals.filter((p) => p.ticket === row.ticket);
      return {
        ticket: row.ticket,
        title: row.title,
        rank: i + 1,
        score: row.score,
        change: changeOf(row.score, row.previous_score),
        parts: PART_KEYS.map((key) => bar(key, row.parts)),
        validity: row.parts.validity,
        project: projectOf(row.parts.project.points),
        judged: row.judged,
        proposals: own,
        open: own.filter((p) => p.acceptable).length,
        url: LINEAR_ISSUE + row.ticket
      };
    });
  const read = data.latest?.read;
  return {
    run: data.latest && {
      at: data.latest.at,
      read: Array.isArray(read) ? read.length : 0,
      proposals: proposals.length
    },
    all,
    rows: all.filter(
      (r) =>
        (!filter.proposalsOnly || r.open > 0) &&
        (filter.project === 'all' || r.project === filter.project)
    )
  };
};

/** The row of a ticket in the whole index, so a pane stays open under a filter that hides its row; null for one not indexed */
export const refineRow = (
  view: RefineView | null,
  ticket: string | null
): RefineRow | null => view?.all.find((r) => r.ticket === ticket) ?? null;

/** The ticket's validity as a sentence: `valid, ×1.0` */
export const validityLine = (v: IndexParts['validity']): string =>
  `${v.value}, ×${v.multiplier.toFixed(1)}`;

export const PROJECT_LABEL: Record<RefineProject, string> = {
  all: 'Project: all',
  started: 'Started project',
  open: 'Open project',
  none: 'No project'
};

/** The change as the table prints it: `▲ 5`, `▼ 3`, `0` or `new` */
export const changeText = (c: Change): string =>
  c.kind === 'new'
    ? 'new'
    : c.kind === 'same'
      ? '0'
      : `${c.kind === 'up' ? '▲' : '▼'} ${c.by}`;
