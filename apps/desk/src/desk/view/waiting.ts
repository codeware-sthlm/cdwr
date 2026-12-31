import type { SnoozeRow } from '../../supabase';
import { PENDING_MAX_MS, type PrCommandState } from '../commands';
import { CONFIRM_MS, asksReadyLabel } from '../constants';
import { plural } from '../format';
import {
  type Blocker,
  type Model,
  type WatchRef,
  isRealGap,
  prOf
} from '../model';
import { openApply } from '../parsers';
import type { ControlsUi, Detail } from '../state';
import type {
  PrRef,
  QueueAfter,
  QueueGap,
  QueueParked,
  QueueRequest,
  WatchEntry
} from '../types';

import { copilotStall, prWaitPlain } from './parked';
import { livePr, queuePr } from './pr';

// The Waiting on you card: everything that waits on you, furthest along first, each with how long it has waited

/** Rows the phone shows before "+ n more — open all" */
export const PHONE_ROWS = 2;
/** Rows the desktop shows before "+ n more — open all" */
export const DESKTOP_ROWS = 4;

export type WaitRow = {
  id: string;
  title: string;
  url: string;
  kind:
    | 'review'
    | 'hand-offs'
    | 'request'
    | 'question'
    | 'plan'
    | 'ready to label'
    | 'approved'
    | 'gap'
    | 'cleanup';
  /** The ticket's pull request; null without one */
  pr: PrRef | null;
  /** Minutes waited; null without activity to tell */
  age: number | null;
  /** Open hand-off items; null for any other kind */
  count: number | null;
  /** The open blockers as "COD-693 · PR 755, COD-700"; empty when none */
  blockers: string;
  /** Plain-text note on a PR parked on review fixes; empty otherwise */
  wait: string;
  /** Why the watch's own merge holds, as the queue view says it; null when it does not */
  held: string | null;
  /** Approved on GitHub while the watch's own hold lasts, so Merge is Håkan's to press; false for every other row */
  approved: boolean;
  /** main's ruleset wants Håkan's review on GitHub; false for every other row */
  reviewRequired: boolean;
  /** The changed files main's ruleset requires a review for; null when unread or not a review row */
  reviewPaths: readonly string[] | null;
  /** The open steps due before the merge, on a review row; empty for every other row */
  before: readonly string[];
  /** ISO time of the activity event the wait counts from; null without activity */
  gateAt: string | null;
  /** Snoozed until something changes; such a row leaves every count */
  snoozed: boolean;
  /** The audit's gap a gap or cleanup row stands for; null for any other kind */
  gap: WaitGap | null;
  /** What the agent asked of you, for a request row; null for any other kind */
  request: QueueRequest | null;
  /** What you did since the queue view was written, so the row waits on nothing; such a row stays, muted, and leaves every count. Null while it waits */
  settled: string | null;
  /** A question or request whose gate asks for a rerun (`gate:rerun`) of a PR the watch holds, live, with failed checks: the host and PR the Rerun sends. Null for every other row */
  rerun: { host: string; pr: number } | null;
};

/**
 * Checks failed on the watched PR's head, read from `ci` alone: the watch freezes `state` while
 * the ticket is outside review, so a `failing` state can outlive a green rerun. A conflict beats
 * failing checks, as in the watch: they are stale and the rebase reruns them
 */
export const ciFailed = (e: WatchEntry | undefined): boolean =>
  e !== undefined &&
  e.conflicting !== true &&
  e.state !== 'conflicting' &&
  (e.ci === 'FAILURE' || e.ci === 'ERROR');

/** The Rerun a gate:rerun question or request offers: the watch's live hold of the ticket's PR while its checks failed; null otherwise, so the row keeps its usual button */
export const gateRerun = (
  m: Pick<Model, 'watch' | 'gateKinds' | 'controls'>,
  id: string,
  kind: WaitRow['kind'],
  pr: PrRef | null
): WaitRow['rerun'] => {
  // Without desk controls nothing can be sent, so the row keeps its Answer
  if (m.controls === null) return null;
  if (kind !== 'question' && kind !== 'request') return null;
  if (m.gateKinds.get(id) !== 'rerun') return null;
  const watched = m.watch.get(id);
  if (
    !watched ||
    watched.entry.state === 'merged' ||
    watched.entry.state === 'closed' ||
    (pr !== null && String(watched.entry.pr) !== String(pr)) ||
    !ciFailed(watched.entry)
  )
    return null;
  return { host: watched.host, pr: watched.entry.pr };
};

/** A gap as the Waiting on you rows carry it: its audit kind, what is wrong, the one fix, and the tickets it covers (several for cleanup) */
export type WaitGap = {
  kind: string;
  what: string;
  fix: string;
  tickets: { id: string; title: string }[];
};

/** The audit kind folded into one cleanup row: a closed ticket still carrying an agent label, a one-label fix each */
export const CLEANUP_GAP = 'label-on-closed';

/** What a settled question or plan row says once a person has answered it */
const ANSWERED = 'answered · agent picks it up';

/** The id of the one cleanup row */
export const CLEANUP_ID = 'cleanup';

/** The first command a gap's fix names in a code span, for the Copy button; null without one */
export const fixCommand = (fix: string): string | null =>
  /`([^`]+)`/.exec(fix)?.[1] ?? null;

/**
 * Whether a snooze still holds for a row. It holds while the row has the kind it was snoozed
 * in and no newer gate event has come since; a row the snooze no longer holds for is awake
 * again, and the stale snooze row is simply ignored until a new snooze overwrites it.
 */
export const isSnoozed = (
  row: { id: string; kind: WaitRow['kind'] },
  gateAt: string | null,
  snoozes: readonly SnoozeRow[]
): boolean => {
  const snooze = snoozes.find((s) => s.ticket === row.id);
  if (!snooze || snooze.kind !== row.kind) return false;
  if (gateAt === null) return true;
  return (
    snooze.event_at !== null &&
    Date.parse(gateAt) <= Date.parse(snooze.event_at)
  );
};

/** What the snooze buttons need: whether the controls are on, the tickets in flight and the notes to show */
export type SnoozeUi = {
  on: boolean;
  busy: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  label: LabelUi;
  pr: PrUi;
};

/** What the Copilot and Merge buttons need: what the hosts watch and the commands sent, and the viewer's side of the controls */
export type PrUi = {
  watch: ReadonlyMap<string, WatchRef>;
  commands: ReadonlyMap<string, PrCommandState>;
  controls: Pick<ControlsUi, 'mergeConfirm' | 'prSending' | 'prNotes'>;
};

/** What the Label buttons need: the viewer's side of the controls */
export type LabelUi = Pick<
  ControlsUi,
  'labelConfirm' | 'labelling' | 'labelled' | 'labelNotes'
>;

export type LabelState =
  'idle' | 'confirming' | 'labelling' | 'labelled' | { note: string };

/** The snooze buttons' state from the model and the viewer's side of the controls */
export const snoozeUi = (m: Model, c: ControlsUi): SnoozeUi => ({
  on: m.controls !== null,
  busy: c.snoozing,
  notes: c.snoozeNotes,
  label: c,
  pr: { watch: m.watch, commands: m.prCommands, controls: c }
});

/** Where a ticket's Label button stands: asking to confirm, in flight, done for a while, or refused with a note */
export const labelState = (
  ticket: string,
  ui: LabelUi,
  now: number,
  gateAt: string | null = null
): LabelState => {
  if (ui.labelling.has(ticket)) return 'labelling';
  const labelled = ui.labelled.get(ticket);
  // Labelled from here, until the queue drops the row; a row whose gate moved on since came
  // back as ready to label and is live again
  if (
    labelled !== undefined &&
    now - labelled <= PENDING_MAX_MS &&
    (gateAt === null || Date.parse(gateAt) <= labelled)
  )
    return 'labelled';
  const note = ui.labelNotes.get(ticket);
  if (note) return { note };
  const asked = ui.labelConfirm.get(ticket);
  return asked !== undefined && now - asked < CONFIRM_MS
    ? 'confirming'
    : 'idle';
};

/**
 * Forgets the labels this desk sent for tickets a loaded queue view no longer lists as ready to
 * label: the queue took them, and a ticket that comes back starts fresh
 */
export const forgetLabelled = (
  labelled: Map<string, number>,
  toLabel: readonly { ticket: string }[] | null,
  requests: readonly QueueRequest[] = []
): void => {
  if (toLabel === null) return;
  const listed = new Set([
    ...toLabel.map((x) => x.ticket),
    // An open request to label a ticket keeps the mark while the label may still be pending
    ...requests.flatMap((r) =>
      r.items.flatMap((x) =>
        asksReadyLabel(x) && x.target !== null ? [x.target] : []
      )
    )
  ]);
  for (const ticket of [...labelled.keys()])
    if (!listed.has(ticket)) labelled.delete(ticket);
};

/** The watch's hold of the row's PR while it is open; the watch is keyed by ticket and can still hold an older or a merged PR. The merge button, the loop's checks and a phone card's action read the same one */
export const watchedPr = (
  m: Pick<Model, 'watch'>,
  row: { ticket: string; pr: PrRef | null }
): WatchRef | null => {
  const watched = m.watch.get(row.ticket);
  if (
    !watched ||
    watched.entry.state === 'merged' ||
    watched.entry.state === 'closed' ||
    (row.pr !== null && String(watched.entry.pr) !== String(row.pr))
  )
    return null;
  return watched;
};

/** What the watch's verdict starts with while a ruleset review is missing */
const RULESET_HELD = "needs Håkan's approval on GitHub";

/** The watch's verdict while a ruleset review is missing, in its words (guard.jq `ruleset_gate`): the first path, the rest counted */
const needsApproval = (paths: readonly string[]): string =>
  paths.length === 0
    ? RULESET_HELD
    : `${RULESET_HELD} (${paths[0]}${paths.length > 1 ? `, +${paths.length - 1} more` : ''})`;

/** Why the scheduler would refuse to merge the PR, in its words (guard.jq `desk_verdict`); null when it would not */
export const mergeBlocker = (e: WatchEntry): string | null => {
  if (e.state === 'merged' || e.state === 'closed') return `PR is ${e.state}`;
  if (e.draft) return 'PR is a draft';
  if (e.state === 'queued') return 'already in the merge queue';
  if (e.conflicting === true || e.state === 'conflicting')
    return 'conflicts with main';
  if (e.conflicting === null || e.mergeable === 'UNKNOWN')
    return 'GitHub has not checked for conflicts yet';
  if (e.ci === null || e.threads === null) return 'no check data yet';
  if (e.ci !== 'SUCCESS') return `checks ${e.ci.toLowerCase()}`;
  if (e.threads > 0)
    return `${e.threads} unresolved ${e.threads === 1 ? 'thread' : 'threads'}`;
  // The gate's own words, its refusals when it could not check included; older entries carry reviewNeeded only
  if (e.reviewWhy) return e.reviewWhy;
  if (e.reviewNeeded === true) return needsApproval(e.reviewPaths ?? []);
  return null;
};

/** What the entry says of Copilot's review: the button to ask for one, a note on where it stands, or null when the entry does not say */
export const copilotView = (
  e: WatchEntry
): 'button' | { note: string } | null =>
  e.copilot === null
    ? null
    : e.copilot === 'none'
      ? 'button'
      : {
          note: e.copilot === 'requested' ? 'Copilot asked' : 'Copilot reviewed'
        };

/** Why the last request for a key failed or was refused: the desk's own note, else the refused row's; empty when neither */
export const whyNot = (
  key: string,
  ui: PrUi,
  sent: PrCommandState | undefined
): string =>
  ui.controls.prNotes.get(key) ?? (sent?.state === 'refused' ? sent.note : '');

/** True while the command was applied and no watch snapshot newer than that has arrived to say what became of it */
export const awaitsWatch = (
  sent: PrCommandState | undefined,
  entry: WatchEntry
): boolean =>
  sent?.state === 'applied' &&
  !(
    sent.at !== null &&
    entry.at !== null &&
    Date.parse(entry.at) > Date.parse(sent.at)
  );

/** Open blockers as text: the ticket, with its PR when it has one */
export const blockerText = (bs: readonly Blocker[]): string =>
  bs.map((b) => (b.pr ? `${b.ticket} · PR ${b.pr}` : b.ticket)).join(', ');

/** The kind as the row shows it */
export const rowLabel = (r: WaitRow): string =>
  r.kind === 'approved'
    ? `approved · waits on ${r.blockers}`
    : r.kind === 'hand-offs'
      ? `hand-offs · ${r.count ?? 0}`
      : r.kind === 'request'
        ? `request · ${r.request?.items.length === 1 ? r.request.items[0].action : plural(r.request?.items.length ?? 0, 'ask', 'asks')}`
        : r.kind === 'gap'
          ? `gap · ${r.gap?.kind ?? ''}`
          : r.kind === 'cleanup'
            ? `cleanup · ${r.count ?? 0}`
            : r.kind;

/** Whether the watch's verdict is the ruleset's missing review */
export const isRulesetHeld = (held: string | null): boolean =>
  held !== null && held.startsWith(RULESET_HELD);

/** Whether a review row waits on Håkan's approval on GitHub: main's ruleset wants it (older views say so only in `held`) and he has not given it */
export const needsGithubApproval = (
  r: Pick<WaitRow, 'kind' | 'pr' | 'reviewRequired' | 'held' | 'approved'>
): boolean =>
  r.kind === 'review' &&
  r.pr !== null &&
  !r.approved &&
  (r.reviewRequired || isRulesetHeld(r.held));

/**
 * Whether a review row is Håkan's to merge: it has a PR and the watch holds nothing, or he approved
 * it on GitHub while another hold lasts. The hold that is the missing review itself never offers it;
 * a failing check or a conflict still disables the button (mergeBlocker)
 */
export const offersMerge = (r: WaitRow): boolean =>
  r.kind === 'review' &&
  r.pr !== null &&
  (r.held === null || (r.approved && !isRulesetHeld(r.held)));

/**
 * Whether a review row's button is Merge, on the phone and the desktop alike: `offersMerge`, and no
 * wait or stall on the row (as the phone always had it), no step due before the merge and no open
 * blocker. The one rule, so a new condition lands on both devices. A review still wanted is the
 * phone's own extra gate
 */
export const mergesNow = (r: WaitRow): boolean =>
  offersMerge(r) && r.wait === '' && r.before.length === 0 && r.blockers === '';

/** What a row needing Håkan's review on GitHub says */
export const REVIEW_NEEDED =
  "Needs your approval on GitHub: main's ruleset requires your review";

/**
 * The held line under a review row: the ruleset named as the blocker, any other verdict as it is.
 * An approval never releases the watch's own hold, so it only changes what the line tells to do;
 * the watch sends `approved` only for a hold that lasts
 */
export const heldText = (held: string, approved = false): string =>
  isRulesetHeld(held)
    ? REVIEW_NEEDED
    : approved
      ? `Approved on GitHub, press Merge. Held: ${held}`
      : `Merge held: ${held}`;

/** The protected paths line under a row needing the review: the first 3 files, none matched, or not read */
export const reviewPathsText = (paths: readonly string[] | null): string =>
  paths === null
    ? 'Protected paths could not be read'
    : paths.length === 0
      ? 'No changed file matches the protected paths'
      : `Protected paths: ${paths.slice(0, 3).join(', ')}${paths.length > 3 ? `, +${paths.length - 3} more` : ''}`;

/**
 * What waits on you, furthest along first: gaps that stop work, PRs to review, hand-offs,
 * requests, questions, plans, tickets to label, then the closed tickets to clean up as one row;
 * approved plans held by a blocker come last. Candidate gaps are hints for the review, not rows
 */
export const waitRows = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date
): WaitRow[] => {
  const row = (
    id: string,
    kind: WaitRow['kind'],
    opts: {
      blockers?: readonly Blocker[];
      count?: number;
      stall?: string | null;
      held?: string | null;
      approved?: boolean;
      reviewRequired?: boolean;
      reviewPaths?: readonly string[] | null;
      before?: readonly string[];
      gateAt?: string;
      settled?: string | null;
    } = {}
  ): WaitRow => {
    const { title, url } = m.get(id);
    const gateAt = opts.gateAt ?? m.gateAt.get(id) ?? null;
    const pr = prOf(details, id, queuePr(m, id));
    return {
      id,
      title,
      url,
      kind,
      pr,
      age: m.waitAge.get(id) ?? null,
      count: opts.count ?? null,
      blockers: blockerText(opts.blockers ?? []),
      wait: [prWaitPlain(m, id), opts.stall].filter(Boolean).join('. '),
      held: opts.held ?? null,
      approved: opts.approved ?? false,
      reviewRequired: opts.reviewRequired ?? false,
      reviewPaths: opts.reviewPaths ?? null,
      before: opts.before ?? [],
      gateAt,
      snoozed: isSnoozed({ id, kind }, gateAt, m.snoozes),
      gap: null,
      request: null,
      settled: opts.settled ?? null,
      rerun: gateRerun(m, id, kind, pr)
    };
  };
  const open = (id: string): readonly Blocker[] => m.blockers.get(id) ?? [];
  // A ticket outside the desk's index is a stub without a title; the gap carries its own
  const ticketOf = (g: QueueGap) => ({
    id: g.ticket,
    title: m.get(g.ticket).title || g.title || ''
  });
  const real = m.gaps.filter(isRealGap);
  // A gap is fixed, not snoozed: its row never sleeps. Its age would be the ticket's gate
  // event, not how long the gap has stood, so it shows none
  const gapRow = (g: QueueGap): WaitRow => {
    const t = ticketOf(g);
    return {
      ...row(g.ticket, 'gap'),
      title: t.title,
      age: null,
      snoozed: false,
      gap: { kind: g.kind, what: g.what, fix: g.fix, tickets: [t] }
    };
  };
  const closed = real.filter((g) => g.kind === CLEANUP_GAP);
  const cleanup: WaitRow[] = closed.length
    ? [
        {
          id: CLEANUP_ID,
          title: 'Closed tickets still carrying an agent label',
          url: '',
          kind: 'cleanup',
          pr: null,
          age: null,
          count: closed.length,
          blockers: '',
          wait: '',
          held: null,
          approved: false,
          reviewRequired: false,
          reviewPaths: null,
          before: [],
          gateAt: null,
          snoozed: false,
          request: null,
          settled: null,
          rerun: null,
          gap: {
            kind: CLEANUP_GAP,
            what: `${closed.length} closed ${closed.length === 1 ? 'ticket still carries' : 'tickets still carry'} an agent label`,
            fix: closed[0].fix,
            tickets: closed.map(ticketOf)
          }
        }
      ]
    : [];
  // An answer settles a row only when it came after the queue view that lists the question
  const answeredSince = (id: string): boolean => {
    const at = m.answered.get(id);
    return m.viewAt !== null && at !== undefined && Date.parse(at) > m.viewAt;
  };
  const before = (kind: 'plan' | 'question') =>
    m.before
      .filter((x) => (x.kind === 'plan' ? 'plan' : 'question') === kind)
      .map((x) =>
        row(x.ticket, kind, {
          blockers: open(x.ticket),
          settled: answeredSince(x.ticket) ? ANSWERED : null
        })
      );
  // What you did on a review row since the queue view was written, from the PR's newest GitHub event
  const settledReview = (x: QueueAfter): string | null => {
    if (m.viewAt === null) return null;
    const { live } = livePr(m, details, x);
    if (!live || live.at <= m.viewAt) return null;
    if (live.state === 'merged') return 'merged · agent picks it up';
    if (live.state === 'in merge queue') return 'in merge queue';
    // An approval settles only a row the ruleset alone holds; any other hold still wants Merge pressed
    const held = x.held ?? null;
    if (
      live.state === 'approved' &&
      (isRulesetHeld(held) || (held === null && x.reviewRequired === true))
    )
      return 'approved · watch merges it';
    return null;
  };
  const stall = (p: QueueParked | undefined) =>
    p ? copilotStall(p, now) : null;
  const rest: WaitRow[] = [
    ...m.prs.map((x) =>
      row(x.ticket, 'review', {
        blockers: open(x.ticket),
        stall: stall(m.prWaits.get(x.ticket)),
        held: x.held ?? null,
        approved: x.approved ?? false,
        reviewRequired: x.reviewRequired ?? false,
        reviewPaths: x.reviewPaths ?? null,
        before: x.before ?? [],
        settled: settledReview(x)
      })
    ),
    // A stalled wait on Copilot whose PR is not among the open ones still wants the Copilot button
    ...m.parked.flatMap((p) => {
      const why = stall(p);
      return why === null ? [] : [row(p.ticket, 'review', { stall: why })];
    }),
    ...m.handoffs.map((x) =>
      row(x.ticket, 'hand-offs', {
        count:
          (x.items?.length ?? 0) + openApply(m.apply.get(x.ticket) ?? []).length
      })
    ),
    ...m.requests.map((x): WaitRow => ({
      // The newest ask wakes a snoozed row
      ...row(x.ticket, 'request', { gateAt: x.at }),
      title: m.get(x.ticket).title || x.title || '',
      request: x
    })),
    ...before('question'),
    ...before('plan'),
    ...m.toLabel.map((x) => row(x.ticket, 'ready to label')),
    ...cleanup,
    ...m.heldApprovals.map((h) =>
      row(h.ticket, 'approved', { blockers: h.blockers })
    )
  ];
  // One row per ticket: a ticket another row or the cleanup row already lists keeps that row,
  // and a ticket with several gaps shows the first the audit gives
  const listed = new Set([
    ...rest.map((r) => r.id),
    ...closed.map((g) => g.ticket)
  ]);
  const gaps: WaitRow[] = [];
  for (const g of real) {
    if (g.kind === CLEANUP_GAP || listed.has(g.ticket)) continue;
    listed.add(g.ticket);
    gaps.push(gapRow(g));
  }
  return [...gaps, ...rest];
};

/** The rows with the settled ones after all the others, each group in its order, so a settled row never takes a visible slot */
export const settledLast = <T extends { settled: string | null }>(
  rows: readonly T[]
): T[] => [
  ...rows.filter((r) => r.settled === null),
  ...rows.filter((r) => r.settled !== null)
];

/** The rows that count toward the card's badge; approved rows only wait on a blocker, snoozed ones on a change, settled ones on the agent */
export const countedRows = <
  T extends { kind: string; snoozed: boolean; settled: string | null }
>(
  rows: readonly T[]
): T[] =>
  rows.filter((r) => r.kind !== 'approved' && !r.snoozed && r.settled === null);
