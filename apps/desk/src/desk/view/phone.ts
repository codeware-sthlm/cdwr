import {
  type Problem,
  SHARED_KEY,
  type TenantApp,
  type TenantDeploy,
  type TenantRow
} from '@codeware/shared/util/platform-problems';

import { type Item, appDown, items, sharedSha } from '../../tenants/actions';
import type { TenantEntry, TenantsView } from '../../tenants/status';
import type { PrCommandState } from '../commands';
import { CONFIRM_MS, GH_PR } from '../constants';
import { NONE, plural } from '../format';
import { type Model, type SentryRow, agentState } from '../model';
import { type Detail, counterpartOf, landingOf, showsPage } from '../state';
import type { CardDetails, PrRef, WatchEntry } from '../types';

import type { Loop, LoopGroup } from './loops';
import type { Page } from './nav';
import { watchedPr } from './needs-buttons';
import {
  type Motion,
  type StateWidget,
  type Tone,
  WIDGET_PART
} from './overview';
import {
  type DecideRow,
  type Digest,
  type FlightStage,
  sinceLabel
} from './overview-flow';
import type { StatusTone } from './queue';
import { motionsOn, moves, siteName } from './sites';
import {
  type WaitRow,
  ciFailed,
  fixCommand,
  heldText,
  isRulesetHeld,
  mergeBlocker,
  mergesNow,
  offersMerge,
  reviewPathsText
} from './waiting';

// The phone desk's data: the compact Overview, the wait items other pages read, and the Platform
// page, read from the same rows the desktop cards use. The desk commands sent from these pages are Ready on a Ready
// to label item, the deck's `ready` command, a stuck PR's Rerun or Merge, and Merge on a review
// the desk offers Merge for (`mergesNow`) unless a review is still wanted; the rest are links.
// Pure.

/** The groups of the Waiting on me page, most urgent first */
export const PHONE_GROUPS = [
  { id: 'production', title: 'Blocks production' },
  { id: 'blocking', title: 'Blocks other tickets' },
  // What waits on you without holding another ticket back: hand-offs, requests, labels
  { id: 'other', title: 'Also waiting on you' },
  { id: 'plan', title: 'Plan questions' },
  { id: 'stuck', title: 'Stuck' }
] as const;

export type PhoneGroup = (typeof PHONE_GROUPS)[number]['id'];

/** What the card's one action does: open a link, open a page of the desk, label it ready, send the PR's rerun or merge command (a stuck PR's, or a review's Merge where `mergesNow` holds), or nothing the phone can do */
export type PhoneAction =
  | { kind: 'approve'; label: string; href: string }
  | { kind: 'open'; label: string; href: string }
  | { kind: 'page'; label: string; page: Page }
  | {
      kind: 'ready';
      ticket: string;
      label: string;
      disabled: boolean;
      /** Under the button: waiting for the queue, or why the command was refused */
      note: string | null;
    }
  | { kind: 'rerun'; ticket: string; host: string; pr: number }
  | { kind: 'merge'; ticket: string; host: string; pr: number }
  | { kind: 'mac' };

/** What a Ready button reads: its confirm window, the deck's sending set and notes, and the ready commands' states */
export type PhoneReady = {
  /** `ready COD-n` -> when the first press asked to confirm; a Label's own `COD-n` entry never counts */
  confirm: ReadonlyMap<string, number>;
  /** The deck commands on their way, keyed `ready COD-n` */
  sending: ReadonlySet<string>;
  /** Why a deck command failed to send, keyed as `sending` */
  notes: ReadonlyMap<string, string>;
  /** The newest `ready` command per ticket */
  states: ReadonlyMap<string, PrCommandState>;
  now: number;
};

const NO_READY: PhoneReady = {
  confirm: new Map(),
  sending: new Set(),
  notes: new Map(),
  states: new Map(),
  now: 0
};

/** The Ready button and the state word of a Ready to label item: sending, labelled, confirming or idle */
const readyOf = (
  ticket: string,
  ready: PhoneReady
): { state: string; tone: StatusTone; action: PhoneAction } => {
  const key = `ready ${ticket}`;
  const row = ready.states.get(ticket);
  const button = (label: string, disabled: boolean, note: string | null) =>
    ({ kind: 'ready', ticket, label, disabled, note }) as const;
  if (ready.sending.has(key) || row?.state === 'pending')
    return {
      state: 'Labelling',
      tone: 'info',
      action: button('Sending…', true, null)
    };
  // A refusal from the send itself is newer than any stored row
  const local = ready.notes.get(key) ?? null;
  if (local === null && row?.state === 'applied')
    return {
      state: 'Labelled',
      tone: 'ok',
      action: button('Labelled', true, 'waiting for the queue')
    };
  const asked = ready.confirm.get(key);
  const confirming = asked !== undefined && ready.now - asked < CONFIRM_MS;
  // A new attempt hides the old refusal, so it never reads as the answer to this one
  return {
    state: 'Ready to label',
    tone: 'muted',
    action: confirming
      ? button('Confirm Ready', false, null)
      : button(
          'Ready',
          false,
          local ?? (row?.state === 'refused' ? row.note : null)
        )
  };
};

export type PhoneItem = {
  /** Unique within the list: the ticket (or problem) and what it waits on */
  key: string;
  /** The ticket, or the platform problem's row */
  id: string;
  title: string;
  /** The ticket's Linear page; empty for a platform problem */
  url: string;
  pr: PrRef | null;
  group: PhoneGroup;
  /** Approve now, Needs approval, Approval dismissed, Approved, Ready to merge, Merge blocked for a review; the wait's own word for the rest */
  state: string;
  tone: StatusTone;
  /** Your review, Any approver, Question, Gap, … */
  kind: string;
  /** One line: why it waits */
  why: string;
  /** Minutes waited; null without activity to tell */
  age: number | null;
  action: PhoneAction;
  /** The one-line fix of a stuck item; null for any other */
  fix: string | null;
  /** The raw command the fix names, folded under "Command details"; null when none */
  command: string | null;
  /** Resolves itself: shown only in the quiet "Agent will handle" line, never counted */
  selfResolving: boolean;
  /** What the card's Details fold shows of the ticket; null for a platform problem or a view without it */
  details: CardDetails | null;
  /** The ticket's PR as the watch reads it, for the fold; null without one */
  prDetails: PhoneProgressPr | null;
};

/** A ticket's Details: the queue view's map, else the Not ready row's own */
export const detailsOf = (m: Model, ticket: string): CardDetails | null =>
  m.details.get(ticket) ??
  m.notReady.find((r) => r.ticket === ticket)?.details ??
  null;

const prLink = (pr: PrRef): string => GH_PR + pr;

/** A wait row as the phone shows it, or null for one the phone leaves out */
const itemOf = (
  r: WaitRow,
  m: Model,
  blocks: ReadonlyMap<string, readonly string[]>,
  ready: PhoneReady
): PhoneItem | null => {
  // A watch entry for an older PR than the row's says nothing about this one
  const watched = m.watch.get(r.id)?.entry;
  const base = {
    key: `${r.id}:${r.kind}`,
    id: r.id,
    title: r.title,
    url: r.url,
    pr: r.pr,
    age: r.age,
    fix: null,
    command: null,
    selfResolving: false,
    details: detailsOf(m, r.id),
    prDetails: prOf(
      watched !== undefined &&
        (r.pr === null || String(watched.pr) === String(r.pr))
        ? watched
        : undefined
    )
  } as const;
  const open = (label: string, href: string = r.url): PhoneAction => ({
    kind: 'open',
    label,
    href
  });
  // Done by you since the queue view: the agent takes it from here, so it only joins the quiet line
  if (r.settled !== null)
    return {
      ...base,
      group: 'other',
      state: r.settled,
      tone: 'muted',
      kind: r.kind,
      why: r.settled,
      action: open('Open in Linear'),
      selfResolving: true
    };
  // A question or request that asks for a rerun of failed checks: Rerun from here, as on a stuck
  // review card; answering in Linear stays the second way
  if (r.rerun !== null)
    return {
      ...base,
      group: r.kind === 'question' ? 'plan' : 'other',
      state: 'Needs rerun',
      tone: 'bad',
      kind: r.kind === 'question' ? 'Question' : 'Request',
      // A request keeps its own ask in view: it may ask for more than the rerun
      why: [
        r.kind === 'request' ? r.request?.why || '' : '',
        `Checks failed on the head of PR #${r.rerun.pr}`
      ]
        .filter(Boolean)
        .join(' · '),
      fix: 'Rerun the failed checks, or answer in Linear',
      command: `gh pr checks ${r.rerun.pr} && gh run rerun <run id> --failed`,
      action: { kind: 'rerun', ticket: r.id, ...r.rerun }
    };
  switch (r.kind) {
    case 'review': {
      const e = m.watch.get(r.id)?.entry;
      const paths = r.reviewPaths ?? e?.reviewPaths ?? null;
      const rulesetPath = paths !== null && paths.length > 0;
      const wanted =
        r.reviewRequired || e?.reviewNeeded === true || e?.anyApprover === true;
      const dependents = blocks.get(r.id) ?? [];
      const kind = rulesetPath
        ? 'Your review'
        : e?.anyApprover === true
          ? 'Any approver'
          : 'Review';
      const approve: PhoneAction =
        r.pr === null
          ? open('Open in Linear')
          : { kind: 'approve', label: 'Approve in GitHub', href: prLink(r.pr) };
      const waits = dependents.length
        ? `${dependents.join(', ')} ${dependents.length === 1 ? 'waits' : 'wait'} on it`
        : '';
      // A merge the queue gave up on, only Håkan can merge again
      const queueMiss =
        r.held?.includes('merge queue') === true ||
        m.next.some(
          (x) => x.ticket === r.id && x.reason === 'merge queue failed'
        );
      // Not modelled yet, so skipped: a `Check outdated` (the CI rollup belongs to an older head
      // than the PR), `Behind main` (mergeStateStatus is not in the watch entry the desk reads)
      // and `Holder ended`, which are the self-resolving rows of the Agent will handle line
      if (queueMiss || ciFailed(e)) {
        const failed = ciFailed(e);
        const live = watchedPr(m, { ticket: r.id, pr: r.pr });
        // Failed checks are rerun from the desk; a miss with green checks is merged again, as the
        // watch does not queue a second drop again
        const action: PhoneAction = live
          ? {
              kind: failed ? 'rerun' : 'merge',
              ticket: r.id,
              host: live.host,
              pr: live.entry.pr
            }
          : { kind: 'mac' };
        return {
          ...base,
          group: 'stuck',
          state: queueMiss ? 'Merge queue miss' : 'Needs rerun',
          tone: 'bad',
          kind,
          why: [
            queueMiss
              ? 'The merge queue gave up on the PR'
              : `Checks failed on the head${r.pr === null ? '' : ` of PR #${r.pr}`}`,
            waits
          ]
            .filter(Boolean)
            .join(' · '),
          fix: !failed
            ? 'Merge again to put it back in the queue'
            : queueMiss
              ? 'Rerun the failed checks, then merge again once they are green'
              : 'Rerun the failed checks',
          command:
            failed && live
              ? `gh pr checks ${live.entry.pr} && gh run rerun <run id> --failed`
              : null,
          action
        };
      }
      // A row with a wait or stall (a PR parked on review fixes) is not Håkan's to merge yet
      const merges = offersMerge(r) && r.wait === '';
      const watched = watchedPr(m, { ticket: r.id, pr: r.pr });
      // Merge where the watch holds a live PR and the desk has controls; otherwise the PR's page
      const canMerge = m.controls !== null && watched !== null;
      const mergeOrOpen = (): PhoneAction => {
        // The same rule as the desktop's Needs you row
        if (!mergesNow(r) || r.pr === null) return open('Open in Linear');
        return m.controls !== null && watched !== null
          ? {
              kind: 'merge',
              ticket: r.id,
              host: watched.host,
              pr: watched.entry.pr
            }
          : open('Open PR', prLink(r.pr));
      };
      const approvedHeld = r.approved && !isRulesetHeld(r.held);
      const dismissed = e?.reviewDismissed === true;
      const readyToMerge = merges && !wanted && !dismissed;
      const group = dependents.length ? 'blocking' : 'other';
      // Steps due before the merge and open blockers come first: Merge is not offered over them
      if (merges && (approvedHeld || readyToMerge)) {
        const steps = r.before.length > 0;
        if (!mergesNow(r))
          return {
            ...base,
            group,
            state: steps ? 'Steps before merge' : 'Blocked',
            tone: 'warn',
            kind,
            why: [
              steps
                ? `${plural(r.before.length, 'step', 'steps')} before the merge: ${r.before[0]}`
                : `Waits on ${r.blockers}`,
              waits
            ]
              .filter(Boolean)
              .join(' · '),
            action: open('Open in Linear')
          };
      }
      // Approved on GitHub while the watch's own hold lasts: nothing left to approve, so Merge is
      // next. A hold that is the missing review itself is not approved yet and falls through
      if (approvedHeld) {
        const blocker = merges && watched ? mergeBlocker(watched.entry) : null;
        return {
          ...base,
          group,
          state: blocker === null ? 'Approved' : 'Merge blocked',
          tone: blocker === null ? 'ok' : 'warn',
          kind,
          why: [
            blocker ??
              (r.held === null ? 'Approved on GitHub' : heldText(r.held, true)),
            waits
          ]
            .filter(Boolean)
            .join(' · '),
          action: mergeOrOpen()
        };
      }
      // Nothing holds the merge and no review is wanted: it is Håkan's to merge
      if (readyToMerge) {
        const blocker = watched
          ? mergeBlocker(watched.entry)
          : 'no check data yet';
        return {
          ...base,
          group,
          state: blocker === null ? 'Ready to merge' : 'Merge blocked',
          tone: blocker === null ? 'ok' : 'warn',
          kind,
          why: [
            blocker ??
              (canMerge
                ? 'Checks are green: press Merge'
                : 'Checks are green: merge on GitHub'),
            waits
          ]
            .filter(Boolean)
            .join(' · '),
          action: mergeOrOpen()
        };
      }
      // What else holds the merge once approved: checks, threads, a draft, a conflict, a hold other than the review
      const other = e
        ? mergeBlocker({
            ...e,
            // Only the missing review is the approval's to clear; a guard refusal stays
            reviewWhy: isRulesetHeld(e.reviewWhy ?? null)
              ? null
              : (e.reviewWhy ?? null),
            reviewNeeded: false
          })
        : 'no check data yet';
      const ready =
        wanted &&
        other === null &&
        r.before.length === 0 &&
        (r.held === null || isRulesetHeld(r.held));
      const state = dismissed
        ? 'Approval dismissed'
        : ready
          ? 'Approve now'
          : 'Needs approval';
      const why = dismissed
        ? 'An approval went stale on a push, or was dismissed'
        : state === 'Approve now'
          ? rulesetPath
            ? `${reviewPathsText(paths)}. Checks are green: an approval merges it`
            : 'Checks are green: an approval merges it'
          : r.held !== null
            ? heldText(r.held, r.approved)
            : ((e ? mergeBlocker(e) : null) ?? 'Waiting on a review');
      return {
        ...base,
        group: dependents.length ? 'blocking' : 'other',
        state,
        tone: state === 'Approve now' ? 'ok' : 'warn',
        kind,
        why: [why, waits].filter(Boolean).join(' · '),
        action: approve
      };
    }
    case 'plan':
      return {
        ...base,
        group: 'plan',
        state: 'Plan ready',
        tone: 'info',
        kind: 'Plan',
        why: 'The plan waits for your approval',
        action: open('Open in Linear')
      };
    case 'question':
      return {
        ...base,
        group: 'plan',
        state: 'Open question',
        tone: 'info',
        kind: 'Question',
        why: 'The plan asks you first',
        action: open('Answer in Linear')
      };
    case 'request':
      return {
        ...base,
        group: 'other',
        state: 'Asks you',
        tone: 'warn',
        kind: 'Request',
        why: r.request?.why || 'The agent asked for something',
        action: open('Open in Linear')
      };
    case 'hand-offs':
      return {
        ...base,
        group: 'other',
        state: 'Hand-off',
        tone: 'warn',
        kind: 'Hand-off',
        why: `${plural(r.count ?? 0, 'step', 'steps')} for you, no desk command covers them`,
        action: { kind: 'mac' }
      };
    case 'ready to label':
      return {
        ...base,
        group: 'other',
        kind: 'Label',
        why: 'Unblocked: label it agent:ready to queue it',
        // Without controls nothing can be sent: the label is set in Linear
        ...(m.controls === null
          ? {
              state: 'Ready to label',
              tone: 'muted',
              action: open('Open in Linear')
            }
          : readyOf(r.id, ready))
      };
    case 'gap':
    case 'cleanup': {
      const fix = r.gap?.fix ?? null;
      return {
        ...base,
        group: 'stuck',
        state: r.kind === 'cleanup' ? 'Cleanup' : (r.gap?.kind ?? 'Gap'),
        tone: 'bad',
        kind: r.kind === 'cleanup' ? 'Cleanup' : 'Gap',
        why: r.gap?.what ?? '',
        fix,
        command: fix === null ? null : fixCommand(fix),
        action: { kind: 'mac' }
      };
    }
    // Held by a blocker, so nothing to do yet: it is not in the phone's list either
    case 'approved':
      return null;
  }
};

/** The kinds of platform problem that mean an app does not serve */
const PRODUCTION_KINDS: readonly string[] = ['down', 'deploy', 'no-app'];

/** The open problems that mean production fails: the Blocks production group and the App failing tile */
const productionItems = (tenants: TenantsView): PhoneItem[] =>
  problemItems(
    tenants,
    // A deploy or missing app is raised as warn, yet the app does not serve the new code or at all
    (p) =>
      PRODUCTION_KINDS.includes(p.kind) &&
      (p.kind !== 'down' || p.severity === 'down'),
    (p) => ({
      group: 'production',
      state: p.kind === 'deploy' ? 'Deploy failed' : 'Down',
      tone: 'bad',
      // A failed deploy goes straight to its run; the rest to the Platform page
      action:
        p.kind === 'deploy' && p.run
          ? { kind: 'open', label: 'Open run', href: p.run.url }
          : PLATFORM_ACTION
    })
  );

/** A failed deploy whose app still serves its old release: it waits on a rerun, but production holds */
const behindItems = (tenants: TenantsView): PhoneItem[] =>
  problemItems(
    tenants,
    (p) => p.kind === 'deploy-behind',
    (p) => ({
      group: 'other',
      state: 'Behind · rerun',
      tone: 'warn',
      action: p.run
        ? { kind: 'open', label: 'Rerun on GitHub', href: p.run.url }
        : PLATFORM_ACTION
    })
  );

const PLATFORM_ACTION: PhoneAction = {
  kind: 'page',
  label: 'Open Platform',
  page: 'platform'
};

/** The open problems that pass `pick` as phone items, from fresh tenants only; `fields` sets how each shows */
function problemItems(
  tenants: TenantsView,
  pick: (p: Problem) => boolean,
  fields: (p: Problem) => Pick<PhoneItem, 'group' | 'state' | 'tone' | 'action'>
): PhoneItem[] {
  return (tenants.kind === 'ready' && !tenants.stale ? tenants.problems : [])
    .filter(pick)
    .map((p) => ({
      key: `problem:${p.key}`,
      id: p.row,
      title: p.title,
      url: '',
      pr: null,
      kind: 'Platform',
      why: p.evidence[0] ?? p.threshold,
      age: null,
      fix: null,
      command: null,
      selfResolving: false,
      details: null,
      prDetails: null,
      ...fields(p)
    }));
}

/** Oldest first; one without an age last */
const byAge = (a: PhoneItem, b: PhoneItem): number =>
  (b.age ?? -1) - (a.age ?? -1) || a.key.localeCompare(b.key);

/**
 * Everything that waits on you, grouped by urgency and oldest first within a group. Tickets that
 * block another ticket come first: an approval sits under Blocks other tickets when another ticket
 * is blocked by its ticket. A snoozed row is left out. `ready` sets where each Ready button stands;
 * without it every one is idle.
 */
export const phoneItems = (
  m: Model,
  waits: readonly WaitRow[],
  tenants: TenantsView,
  ready: PhoneReady = NO_READY
): PhoneItem[] => {
  // Ticket -> the tickets it holds back, from every open blocker of a PR, plan or question
  const blocks = new Map<string, string[]>();
  for (const [blocked, bs] of m.blockers)
    for (const b of bs)
      blocks.set(b.ticket, [...(blocks.get(b.ticket) ?? []), blocked]);
  const items = [
    ...productionItems(tenants),
    ...behindItems(tenants),
    ...waits
      .filter((r) => !r.snoozed)
      .map((r) => itemOf(r, m, blocks, ready))
      .filter((x): x is PhoneItem => x !== null)
  ];
  const order = PHONE_GROUPS.map((g) => g.id);
  return items.sort(
    (a, b) => order.indexOf(a.group) - order.indexOf(b.group) || byAge(a, b)
  );
};

/** One ticket the agent works on: its steps, the next one and its PR's checks */
export type PhoneProgress = {
  ticket: string;
  title: string;
  done: number;
  steps: number;
  next: string;
  ci: 'green' | 'running' | 'failing' | null;
  /** The ticket's Linear page */
  url: string;
  /** The first three steps not done, `Step n: <text>` */
  upNext: string[];
  /** The ticket's PR as the watch reads it; null without one */
  pr: PhoneProgressPr | null;
};

/** A working ticket's PR: its checks, Copilot, mergeability and unresolved review threads; null for what the watch does not carry */
export type PhoneProgressPr = {
  number: number;
  ci: 'green' | 'running' | 'failing' | null;
  copilot: 'requested' | 'reviewed' | 'none' | null;
  mergeable: 'mergeable' | 'conflicting' | 'checking' | null;
  threads: number | null;
};

/** Steps shown under "Up next" */
const UP_NEXT = 3;

const TONE: Record<Tone, StatusTone> = {
  ok: 'ok',
  motion: 'info',
  warn: 'warn',
  bad: 'bad',
  unknown: 'muted'
};

const ciOf = (e: WatchEntry | undefined): PhoneProgress['ci'] =>
  e === undefined || e.ci === null
    ? null
    : e.ci === 'SUCCESS'
      ? 'green'
      : e.ci === 'FAILURE' || e.ci === 'ERROR'
        ? 'failing'
        : 'running';

export const prOf = (e: WatchEntry | undefined): PhoneProgressPr | null => {
  if (e === undefined) return null;
  const conflicting =
    e.conflicting === true ||
    e.state === 'conflicting' ||
    e.mergeable === 'CONFLICTING';
  return {
    number: e.pr,
    ci: ciOf(e),
    copilot: e.copilot,
    mergeable: conflicting
      ? 'conflicting'
      : e.mergeable === 'MERGEABLE'
        ? 'mergeable'
        : e.mergeable === 'UNKNOWN' || e.conflicting === null
          ? 'checking'
          : null,
    threads: e.unresolved
  };
};

/** The first steps of the plan not done, as `Step n: <text>` */
const upNextOf = (d: Detail | undefined): string[] =>
  (d?.stepList ?? [])
    .map((s, n) => ({ ...s, n: n + 1 }))
    .filter((s) => s.mark !== 'done')
    .slice(0, UP_NEXT)
    .map((s) => (/^step\b/i.test(s.text) ? s.text : `Step ${s.n}: ${s.text}`));

/** The tickets the agent works on, with the steps of their plan */
export const phoneProgress = (
  m: Model,
  details: ReadonlyMap<string, Detail>
): PhoneProgress[] =>
  m.all
    .filter((i) => agentState(i) === 'working')
    .map((i) => {
      const d = details.get(i.id);
      const entry = m.watch.get(i.id)?.entry;
      return {
        ticket: i.id,
        title: i.title,
        done: d?.done ?? 0,
        steps: d?.steps ?? 0,
        next: d?.next ?? '',
        ci: ciOf(entry),
        url: i.url,
        upNext: upNextOf(d),
        pr: prOf(entry)
      };
    });

// ---------- The Platform page ----------

export type PlatformState = 'down' | 'degraded' | 'ok';

export type PlatformText = { text: string; tone: StatusTone };

/** One app of a site: its deploy, its health and the Sentry tickets of its tenant */
export type PlatformLine = {
  /** `<row key>:<app name>` */
  key: string;
  /** The tenant's slug, or `_shared` */
  row: string;
  name: string;
  /** The Fly app */
  app: string;
  kind: string;
  deploy: PlatformText;
  health: PlatformText;
  /** The open `sentry` tickets of the row */
  sentry: number;
  state: PlatformState;
  tone: StatusTone;
};

export type PhonePlatformPage =
  | { kind: 'loading' | 'empty' }
  | {
      kind: 'ready';
      lines: PlatformLine[];
      /** The lines whose state is ok */
      healthy: number;
      total: number;
      stale: boolean;
      ageMin: number | null;
    };

const STATE_TONE: Record<PlatformState, StatusTone> = {
  down: 'bad',
  degraded: 'warn',
  ok: 'ok'
};

const STATE_RANK: Record<PlatformState, number> = {
  down: 0,
  degraded: 1,
  ok: 2
};

const MOTION_WORD = { restart: 'Restarting', revert: 'Reverting' } as const;

/**
 * Whether the row's open deploy problem covers the app: the run's failed apps on the row name
 * it, or the run names none there (a shared job, or a run from before the per-app results) and
 * so the problem covers every app of the row
 */
const deployFailed = (
  problems: readonly Problem[],
  run: TenantDeploy | null,
  row: TenantRow,
  app: TenantApp
): boolean => {
  if (!problems.some((p) => p.kind === 'deploy' && p.row === row.key))
    return false;
  const failed = (run?.apps ?? []).filter(
    (a) => a.outcome === 'failed' && (a.row ?? SHARED_KEY) === row.key
  );
  return failed.length === 0 || failed.some((a) => a.app === app.app);
};

const lineOf = (
  entry: TenantEntry,
  app: TenantApp,
  problems: readonly Problem[],
  run: TenantDeploy | null,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PlatformLine => {
  const { row } = entry;
  const sha = sharedSha(app);
  const sha7 = sha === null ? null : sha.slice(0, 7);
  const failed = deployFailed(problems, run, row, app);
  const motion = motionsOn(row, motions).find((m) => moves(row, app, [m]));
  const deploy: PlatformText = failed
    ? { text: `Deploy failed ${sha7 ?? NONE}`, tone: 'bad' }
    : motion
      ? {
          text:
            motion.kind === 'deploy'
              ? `Deploying ${sha7 ?? NONE} → ${motion.sha ?? NONE}`
              : MOTION_WORD[motion.kind],
          tone: 'info'
        }
      : app.behind === true
        ? { text: `Behind ${sha7 ?? NONE}`, tone: 'warn' }
        : app.behind === false
          ? { text: `Current ${sha7 ?? NONE}`, tone: 'muted' }
          : { text: sha7 ?? NONE, tone: 'muted' };
  const h = app.health;
  const health: PlatformText =
    h === null
      ? { text: 'not read', tone: 'muted' }
      : !h.ok
        ? {
            text: `failing${h.status === null ? '' : ` · ${h.status}`}`,
            tone: 'bad'
          }
        : h.asleep
          ? { text: 'asleep', tone: 'muted' }
          : { text: h.ms === null ? 'ok' : `ok · ${h.ms} ms`, tone: 'ok' };
  // The tenant's, shown on each of its lines; it says nothing about this app, so it leaves the state alone
  const issues = sentry.filter((s) => s.tenant === row.key).length;
  const state: PlatformState =
    (appDown(app) && h?.asleep !== true) || failed
      ? 'down'
      : app.behind === true || h === null || motion !== undefined
        ? 'degraded'
        : 'ok';
  return {
    key: `${row.key}:${app.app}`,
    row: row.key,
    name: siteName(row),
    app: app.app,
    kind: app.kind,
    deploy,
    health,
    sentry: issues,
    state,
    tone: STATE_TONE[state]
  };
};

/** Whether the tenant rows' app is listed: a tenant's cms and headless apps, every app of the shared row */
const listed = (row: TenantRow, app: TenantApp): boolean =>
  row.key === SHARED_KEY || app.kind === 'cms' || app.kind === 'headless';

type Ready = Extract<TenantsView, { kind: 'ready' }>;

const entriesOf = (v: Ready): TenantEntry[] =>
  v.shared ? [...v.tenants, v.shared] : v.tenants;

const linesOf = (
  v: Ready,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PlatformLine[] =>
  entriesOf(v)
    .flatMap((entry) =>
      entry.row.apps
        .filter((a) => listed(entry.row, a))
        .map((a) =>
          lineOf(
            entry,
            a,
            v.problems,
            v.shared?.row.deploy ?? null,
            motions,
            sentry
          )
        )
    )
    .sort(
      (a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] ||
        Number(a.row === SHARED_KEY) - Number(b.row === SHARED_KEY) ||
        a.name.localeCompare(b.name) ||
        a.app.localeCompare(b.app)
    );

/** The Platform page: one line per app of a tenant (cms, headless) and of the shared row, down first */
export const phonePlatform = (
  tenants: TenantsView,
  motions: readonly Motion[],
  sentry: readonly SentryRow[]
): PhonePlatformPage => {
  if (tenants.kind !== 'ready') return { kind: tenants.kind };
  const lines = linesOf(tenants, motions, sentry);
  return {
    kind: 'ready',
    lines,
    healthy: lines.filter((l) => l.state === 'ok').length,
    total: lines.length,
    stale: tenants.stale,
    ageMin: tenants.ageMin
  };
};

/** A command of the sheet: the same item the Platform page's actions send */
export type PhoneTenantAction = Item;

/** What the sheet of one app line shows */
export type PhoneTenantSheet = {
  key: string;
  /** `<name> · <kind>` */
  title: string;
  app: string;
  /** Deploy, health and Sentry count, one line each */
  status: string[];
  tone: StatusTone;
  /** The row's open `sentry` tickets */
  issues: { id: string; shortId: string | null; title: string; url: string }[];
  /** Restart and Revert of this app, and the site gate; none for the shared row */
  actions: PhoneTenantAction[];
};

const GATE_TEXT: Record<string, string> = {
  'gate close': 'Close the site gate',
  'gate open': 'Open the site gate'
};

/** The sheet of the app line `lineKey`; null when the line is gone */
export const phoneTenantSheet = (
  tenants: TenantsView,
  lineKey: string,
  sentry: readonly SentryRow[],
  motions: readonly Motion[]
): PhoneTenantSheet | null => {
  if (tenants.kind !== 'ready') return null;
  const line = linesOf(tenants, motions, sentry).find((l) => l.key === lineKey);
  const row = entriesOf(tenants).find((e) => e.row.key === line?.row)?.row;
  if (!line || !row) return null;
  const { restarts, rollbacks, gates } = items(row);
  const mine = (i: Item) => i.id.endsWith(` ${line.app}`);
  return {
    key: line.key,
    title: `${line.name} · ${line.kind}`,
    app: line.app,
    status: [
      line.deploy.text,
      line.health.text,
      `${line.sentry} Sentry ${line.sentry === 1 ? 'issue' : 'issues'}`
    ],
    tone: line.tone,
    issues: sentry
      .filter((s) => s.tenant === row.key)
      .map((s) => ({
        id: s.id,
        shortId: s.shortId,
        title: s.title,
        url: s.url
      })),
    actions:
      row.key === SHARED_KEY
        ? []
        : [
            ...restarts.filter(mine),
            ...rollbacks.filter(mine),
            ...gates.map((g) => ({ ...g, text: GATE_TEXT[g.id] ?? g.text }))
          ]
  };
};

// ---------- The Overview, on the phone ----------

/** One state widget as a pill: its part's name, the tone and the headline, opening the phone page it belongs to */
export type PhonePill = {
  part: StateWidget['part'];
  title: string;
  tone: StatusTone;
  headline: string;
  /** The page on the phone, the Platform page for Sites and Deploys; null when the phone has none */
  page: Page | null;
};

/** The loops of one group, in the order the desktop lists them */
export type PhoneLoopGroup = {
  group: LoopGroup;
  title: string;
  loops: Loop[];
};

/** The phone's Overview: pills, loops by group, In flight as one line, the Decide rows and the digest to fold */
export type PhoneOverview = {
  pills: PhonePill[];
  /** The groups with a loop in them, broken first */
  loops: PhoneLoopGroup[];
  /** Every loop still open */
  loopCount: number;
  /** The stages that hold tickets as one line; null while the queue is not loaded */
  flight: string | null;
  decide: DecideRow[];
  digest: Digest;
  /** What the digest counts from: `last 24 h`, `yesterday 09:00`, … */
  since: string;
};

const PHONE_LOOP_GROUPS: readonly { id: LoopGroup; title: string }[] = [
  { id: 'broken', title: 'Broken' },
  { id: 'waiting', title: 'Waiting on you' },
  { id: 'watching', title: 'Watching' }
];

/** In flight as one line: `Ready 2 · Working 1`, or that nothing is in flight; null while the stages are not loaded */
export const flightLine = (
  stages: readonly FlightStage[] | null
): string | null => {
  if (stages === null) return null;
  // Done today is finished work, not in flight
  const held = stages.filter(
    (s) => s.stage !== 'done-today' && s.count !== null && s.count > 0
  );
  return held.length === 0
    ? 'Nothing in flight'
    : held.map((s) => `${s.title} ${s.count}`).join(' · ');
};

/** The Decide rows the phone can open: the Not ready deck (its Decide page), and any page the phone shows; Cinema and Refinement are desktop pages */
export const phoneDecides = (rows: readonly DecideRow[]): DecideRow[] =>
  rows.filter((r) =>
    r.link.page === 'queue'
      ? r.link.tab === 'not-ready'
      : showsPage(r.link.page, 'phone')
  );

/**
 * The Overview as the phone shows it, from what the desktop's Overview works out: the state
 * widgets, the open loops, the stages in flight, the Decide rows and the digest
 */
export const phoneOverview = (
  widgets: readonly StateWidget[],
  loops: readonly Loop[],
  stages: readonly FlightStage[] | null,
  decide: readonly DecideRow[],
  digest: Digest,
  now: Date
): PhoneOverview => ({
  pills: widgets.map((w) => {
    const part = WIDGET_PART[w.part];
    // A desktop page the phone has no counterpart of lands back on the Overview: no tap then
    const page = counterpartOf(part.page, 'phone');
    return {
      part: w.part,
      title: part.title,
      tone: TONE[w.tone],
      headline: w.headline,
      page: page === landingOf('phone') ? null : page
    };
  }),
  loops: PHONE_LOOP_GROUPS.map((g) => ({
    group: g.id,
    title: g.title,
    loops: loops.filter((l) => l.group === g.id)
  })).filter((g) => g.loops.length > 0),
  loopCount: loops.length,
  flight: flightLine(stages),
  decide: phoneDecides(decide),
  digest,
  since: sinceLabel(digest, now)
});
