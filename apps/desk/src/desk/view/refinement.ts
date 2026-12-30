import {
  DRIFT_KINDS,
  type DriftAction,
  type DriftKind,
  type IndexParts,
  KIND_ACTIONS,
  PART_CAPS,
  PROJECT_POINTS,
  type RefineProposal,
  VALIDITIES,
  type Validity,
  indexRowSchema,
  multiplierText,
  refineProposalSchema,
  validityMultiplier
} from '@codeware/shared/util/agent-review';

import type {
  DismissalRow,
  RefinementAcceptRow,
  RefinementPayload
} from '../../supabase';
import { DISMISS_DAYS, LINEAR_ISSUE } from '../constants';
import type { RefineFilter, RefineProject } from '../state';

import type { StatusTone } from './queue';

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
  /** How many of them wait for an answer from him, counted as a row's `open` */
  open: number;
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

/** The re-accept rules of `desk_refine_accept`: an accept with no state (it applied nothing), a refused one unless a split stopped halfway, a pending or drafting one whose claim is stale, and a drafted non-split whose apply claim is stale */
const acceptsAgain = (
  r: RefinementAcceptRow,
  state: ProposalState,
  now: Date
): boolean => {
  const note = r.note ?? '';
  // Accepted before the accept could apply or draft, with or without an action: Accept runs it now.
  // A state this desk does not know reads as accepted too, but the SQL takes only a null one again
  if (state === 'accepted') return (r.state ?? null) === null;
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
      proposals: proposals.length,
      open: proposals.filter((p) => p.acceptable).length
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

/** Which state a row with nothing open shows, the first one its proposals hold: a draft waiting for his yes, then what is in progress, then what is settled */
export const SUMMARY_ORDER = [
  'drafted',
  'drafting',
  'pending',
  'refused',
  'applied',
  'accepted',
  'dismissed'
] as const satisfies readonly ProposalState[];

export type RowSummary =
  | { kind: 'open'; count: number }
  | { kind: 'state'; state: (typeof SUMMARY_ORDER)[number] };

/** Where a row's proposals stand, for its Proposals cell: the open count while any waits for him, else the first state of `SUMMARY_ORDER`; null without proposals */
export const rowSummary = (
  row: Pick<RefineRow, 'open' | 'proposals'>
): RowSummary | null => {
  if (row.open > 0) return { kind: 'open', count: row.open };
  const state = SUMMARY_ORDER.find((s) =>
    row.proposals.some((p) => p.state === s)
  );
  return state === undefined ? null : { kind: 'state', state };
};

/** The ticket's validity as a sentence: `valid, ×1.0` */
export const validityLine = (v: IndexParts['validity']): string =>
  `${v.value}, ${multiplierText(v.multiplier)}`;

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

/** What Accept does to the ticket, one line on each proposal's card */
const ACCEPT_LINES = {
  cancel: (p) => `Cancels ${p.ticket}`,
  merge: (p) => `Marks ${p.ticket} as a duplicate of ${p.target}`,
  're-parent': (p) => `Moves ${p.ticket} under ${p.target}`,
  rewrite: (p) =>
    `Drafts a new description for ${p.ticket}; your yes on the ticket applies it`,
  split: (p) =>
    `Drafts a split of ${p.ticket} into sub-issues; your yes on the ticket creates them`
} satisfies Record<DriftAction, (p: RefineProposal) => string>;

export const acceptLine = (p: RefineProposal): string =>
  ACCEPT_LINES[p.action](p);

/** How a score reads: high from 50, mid from 25; an obsolete ticket is its own band whatever the number */
export type ScoreBand = 'high' | 'mid' | 'low' | 'obsolete';

export const scoreBand = (score: number, validity: Validity): ScoreBand =>
  validity === 'obsolete'
    ? 'obsolete'
    : score >= 50
      ? 'high'
      : score >= 25
        ? 'mid'
        : 'low';

export const BAND_TONE = {
  high: 'review',
  mid: 'info',
  low: 'muted',
  obsolete: 'muted'
} satisfies Record<ScoreBand, StatusTone>;

export const PART_TONE = {
  priority: 'review',
  blocks: 'warn',
  impact: 'bad',
  project: 'info',
  size: 'ok'
} satisfies Record<PartKey, StatusTone>;

export const CHANGE_TONE = {
  up: 'ok',
  down: 'bad',
  same: 'muted',
  new: 'muted'
} satisfies Record<Change['kind'], StatusTone>;

export const VALIDITY_TONE = {
  valid: 'ok',
  unsure: 'warn',
  obsolete: 'muted'
} satisfies Record<Validity, StatusTone>;

/** `a, b and c`; `a, b or c` with `or` */
const joinList = (items: readonly string[], word = 'and'): string =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;

/** The most a ticket can score: the part caps added up */
export const CAP_TOTAL = PART_KEYS.reduce(
  (sum, key) => sum + PART_CAPS[key],
  0
);

/** What a kind of drift is, as the subject of a sentence */
const KIND_PHRASE: Record<DriftKind, string> = {
  duplicate: 'a duplicate',
  superseded: 'a superseded ticket',
  'done-on-main': 'one already done on main',
  'moved-code': 'moved code',
  'no-done': 'a missing definition of done',
  'too-large': 'a ticket that is too large',
  orphaned: 'an orphaned ticket'
};

/** What becomes of a ticket by action, as the end of a sentence */
const ACTION_PHRASE: Record<DriftAction, string> = {
  merge: 'merged',
  cancel: 'canceled',
  rewrite: 'rewritten',
  split: 'split',
  're-parent': 'moved under a new parent'
};

const capitalize = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

/** One sentence for each set of actions the kinds share: `A superseded ticket or one already done on main is canceled.` */
const proposalSentences = (): string[] => {
  const byActions = new Map<string, DriftKind[]>();
  for (const kind of DRIFT_KINDS) {
    const actions = joinList(
      KIND_ACTIONS[kind].map((a) => ACTION_PHRASE[a]),
      'or'
    );
    byActions.set(actions, [...(byActions.get(actions) ?? []), kind]);
  }
  return [...byActions].map(
    ([actions, kinds]) =>
      `${capitalize(
        joinList(
          kinds.map((k) => KIND_PHRASE[k]),
          'or'
        )
      )} is ${actions}.`
  );
};

export type HelpSection = { title: string; paragraphs: readonly string[] };

/** The page's help popover: how the score is built, what a proposal is, and what Accept and Dismiss do */
export const REFINEMENT_HELP: readonly HelpSection[] = [
  {
    title: 'The score',
    paragraphs: [
      `Each open ticket scores out of ${CAP_TOTAL}: ${joinList(
        PART_KEYS.map((key) => `${key} up to ${PART_CAPS[key]}`)
      )}.`,
      `Validity then scales the sum: ${joinList(
        VALIDITIES.map((v) => `${v} ${multiplierText(validityMultiplier(v))}`)
      )}. An obsolete ticket shows its score struck through.`
    ]
  },
  {
    title: 'Proposals',
    paragraphs: [
      `The weekly sweep proposes one fix where a ticket has drifted. ${proposalSentences().join(' ')}`
    ]
  },
  {
    title: 'Accept and Dismiss',
    paragraphs: [
      'Accept applies a cancel, a merge or a move in Linear within a tick. A rewrite or a split first posts a draft on the ticket, and your yes there applies it.',
      `Dismiss closes the proposal. It stays dismissed for ${DISMISS_DAYS} days, and the sweep learns from it.`
    ]
  }
];
