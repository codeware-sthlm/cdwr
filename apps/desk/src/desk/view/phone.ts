import type { Problem } from '@codeware/shared/util/platform-problems';

import type { TenantsView } from '../../tenants/status';
import type { PrCommandState } from '../commands';
import { CONFIRM_MS, GH_PR } from '../constants';
import { plural } from '../format';
import { type Model, agentState } from '../model';
import type { Detail } from '../state';
import type { PrRef, WatchEntry } from '../types';

import type { Page } from './nav';
import { watchedPr } from './needs-buttons';
import type { StateWidget, Tone } from './overview';
import type { StatusTone } from './queue';
import {
  type WaitRow,
  fixCommand,
  heldText,
  isRulesetHeld,
  mergeBlocker,
  reviewPathsText
} from './waiting';

// The phone desk's data: the Home screen and the full Waiting on me page, read from the same
// wait rows the desktop cards use. The desk commands sent from these pages are Ready on a Ready
// to label item, the deck's `ready` command, and a stuck PR's Rerun or Merge; the rest are
// links. Pure.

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

/** What the card's one action does: open a link, open a page of the desk, label it ready, send the PR's rerun or merge command, or nothing the phone can do */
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
  /** Approve now, Needs approval, Approval dismissed for a review; the wait's own word for the rest */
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
};

const ciFailed = (e: WatchEntry | undefined): boolean =>
  e !== undefined &&
  // A conflict beats failing checks, as in the watch: they are stale and the rebase reruns them
  e.conflicting !== true &&
  e.state !== 'conflicting' &&
  (e.state === 'failing' || e.ci === 'FAILURE' || e.ci === 'ERROR');

const prLink = (pr: PrRef): string => GH_PR + pr;

/** A wait row as the phone shows it, or null for one the phone leaves out */
const itemOf = (
  r: WaitRow,
  m: Model,
  blocks: ReadonlyMap<string, readonly string[]>,
  ready: PhoneReady
): PhoneItem | null => {
  const base = {
    key: `${r.id}:${r.kind}`,
    id: r.id,
    title: r.title,
    url: r.url,
    pr: r.pr,
    age: r.age,
    fix: null,
    command: null,
    selfResolving: false
  } as const;
  const open = (label: string): PhoneAction => ({
    kind: 'open',
    label,
    href: r.url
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
      // Approved on GitHub while the watch's own hold lasts: nothing left to approve
      if (r.approved)
        return {
          ...base,
          group: dependents.length ? 'blocking' : 'other',
          state: 'Approved',
          tone: 'ok',
          kind,
          why: [
            r.held === null ? 'Approved on GitHub' : heldText(r.held, true),
            waits
          ]
            .filter(Boolean)
            .join(' · '),
          action: r.pr === null ? open('Open in Linear') : open('Open PR')
        };
      const dismissed = e?.reviewDismissed === true;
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
      // A failed deploy goes straight to its run; the rest to the Sites page
      action:
        p.kind === 'deploy' && p.run
          ? { kind: 'open', label: 'Open run', href: p.run.url }
          : SITES_ACTION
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
        : SITES_ACTION
    })
  );

const SITES_ACTION: PhoneAction = {
  kind: 'page',
  label: 'Open Sites',
  page: 'sites'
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

export type PhoneGroupView = {
  id: PhoneGroup;
  title: string;
  items: PhoneItem[];
};

/** The Waiting on me page: the groups with something in them, and the self-resolving rest for its foot */
export type PhoneWaiting = {
  groups: PhoneGroupView[];
  /** The items Håkan must act on; the Waiting badge counts these */
  count: number;
  /** What resolves itself, for the "Agent will handle" line */
  agent: PhoneItem[];
};

/** The items split into what you must act on and what the agent handles itself */
export const phoneWaiting = (items: readonly PhoneItem[]): PhoneWaiting => {
  const mine = items.filter((i) => !i.selfResolving);
  return {
    groups: PHONE_GROUPS.map((g) => ({
      ...g,
      items: mine.filter((i) => i.group === g.id)
    })).filter((g) => g.items.length > 0),
    count: mine.length,
    agent: items.filter((i) => i.selfResolving)
  };
};

/** The "Agent will handle N" line: the count and the kinds it names */
export const agentLine = (agent: readonly PhoneItem[]): string =>
  `Agent will handle ${agent.length}: ${[...new Set(agent.map((i) => i.state))].join(', ')}`;

export type PhoneTile = {
  id: 'waiting' | 'not-ready' | 'failing' | 'progress';
  label: string;
  count: number;
  tone: 'warn' | 'bad' | 'plain';
};

/** One ticket the agent works on: its steps, the next one and its PR's checks */
export type PhoneProgress = {
  ticket: string;
  title: string;
  done: number;
  steps: number;
  next: string;
  ci: 'green' | 'running' | 'failing' | null;
};

export type PhonePlatform = {
  tone: StatusTone;
  text: string;
  detail: string | null;
};

export type PhoneHome = {
  tiles: PhoneTile[];
  /** The top waiting items, one line each */
  rows: PhoneItem[];
  /** How many waiting items the page lists beyond `rows` */
  more: number;
  agent: PhoneItem[];
  progress: PhoneProgress[];
  platform: PhonePlatform;
};

/** Rows of waiting items the Home screen shows before the Waiting tile */
export const HOME_ROWS = 5;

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

/** The tickets the agent works on, with the steps of their plan */
export const phoneProgress = (
  m: Model,
  details: ReadonlyMap<string, Detail>
): PhoneProgress[] =>
  m.all
    .filter((i) => agentState(i) === 'working')
    .map((i) => {
      const d = details.get(i.id);
      return {
        ticket: i.id,
        title: i.title,
        done: d?.done ?? 0,
        steps: d?.steps ?? 0,
        next: d?.next ?? '',
        ci: ciOf(m.watch.get(i.id)?.entry)
      };
    });

/** The Home screen: four tiles, the top waiting rows, ticket progress and one platform row */
export const phoneHome = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  items: readonly PhoneItem[],
  sites: StateWidget,
  deckCount?: number
): PhoneHome => {
  const waiting = phoneWaiting(items);
  const progress = phoneProgress(m, details);
  const failing = items.filter((i) => i.group === 'production').length;
  // What the Not ready deck shows; without the deck's own count, every ticket the queue view lists
  const notReady = deckCount ?? m.notReady.length;
  const rows = waiting.groups.flatMap((g) => g.items).slice(0, HOME_ROWS);
  return {
    tiles: [
      {
        id: 'waiting',
        label: 'Waiting',
        count: waiting.count,
        tone: waiting.count ? 'warn' : 'plain'
      },
      { id: 'not-ready', label: 'Not ready', count: notReady, tone: 'plain' },
      {
        id: 'failing',
        label: 'App failing',
        count: failing,
        tone: failing ? 'bad' : 'plain'
      },
      {
        id: 'progress',
        label: 'In progress',
        count: progress.length,
        tone: 'plain'
      }
    ],
    rows,
    more: waiting.count - rows.length,
    agent: waiting.agent,
    progress,
    platform: {
      tone: TONE[sites.tone],
      text: sites.headline,
      detail: sites.detail
    }
  };
};
