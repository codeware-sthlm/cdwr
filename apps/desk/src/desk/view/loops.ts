import type { Problem as SiteProblem } from '@codeware/shared/util/platform-problems';

import { type PrCommandState, isResendable } from '../commands';
import { plural } from '../format';
import { type Blocker, type Model, isRealGap } from '../model';
import { type ApplyItem, openApply, parseDeploy } from '../parsers';
import type { Detail } from '../state';
import type { DeployState, QueueGap, WatchEntry } from '../types';

import { type NeedsAction, needsRowsOf } from './overview';
import { ciOf } from './pr';
import { type WaitRow, isRulesetHeld, waitRows, watchedPr } from './waiting';

// The loop model of the Overview: everything the queue is still working through or waiting on, each with
// why, since when and the one action that moves it. Pure; a loop closes when the state behind it resolves.

export type LoopKind =
  | 'apply-stopped'
  | 'before-merge'
  | 'after-merge'
  | 'handoff'
  | 'deploy-failed'
  | 'merge-queue'
  | 'gap'
  | 'command-refused'
  | 'review'
  | 'plan'
  | 'question'
  | 'label'
  | 'request'
  | 'approved';

/** Broken: stuck until someone acts. Waiting: waits on you. Watching: the agent or a deploy is on it */
export type LoopGroup = 'broken' | 'waiting' | 'watching';

/** The image of a host's deploy loop, and the state it is in */
export type HostDeploy = {
  image: 'agent' | 'desk' | 'nuc';
  phase: 'rolled-back' | 'stuck' | 'failed';
};

export type Loop = {
  /** Stable while the loop lasts: `<kind>:<ticket>`, or `deploy:<host>:<image>` for a host's */
  id: string;
  kind: LoopKind;
  group: LoopGroup;
  /** The ticket it is about; null for the platform's */
  ticket: string | null;
  /** ISO time it began; null when the source does not say */
  since: string | null;
  /** The ticket's title; null for the platform's loops, which have none */
  title: string | null;
  why: string;
  /** The second line of its row: what you would otherwise open the ticket to read; null when there is none */
  detail: string | null;
  /** The button it offers; null while none does */
  action: NeedsAction | null;
  /** Set on a host's deploy loop: which image, in which state */
  deploy?: HostDeploy;
};

/** How long a host's rolled-back image counts as being watched before it is broken */
export const DEPLOY_WATCH_MS = 24 * 36e5;

/** The loop kinds a wait row maps straight onto */
type RowLoopKind = Extract<
  LoopKind,
  'handoff' | 'request' | 'question' | 'plan' | 'label' | 'approved'
>;

/** The wait row kinds that map straight onto a loop kind */
const ROW_KIND: Record<
  Exclude<WaitRow['kind'], 'review' | 'gap' | 'cleanup'>,
  RowLoopKind
> = {
  'hand-offs': 'handoff',
  request: 'request',
  question: 'question',
  plan: 'plan',
  'ready to label': 'label',
  approved: 'approved'
};

/** The open apply items a stopped list holds up: all of them for an invalid list, else the refused ones */
const stuckItems = (
  m: Pick<Model, 'watch'>,
  g: QueueGap,
  open: readonly ApplyItem[]
): ApplyItem[] => {
  const list = m.watch.get(g.ticket)?.entry.apply;
  if (list) {
    if (list.invalid !== null) return [...open];
    const refused = new Set(
      list.items.filter((i) => i.status === 'refused').map((i) => i.spec)
    );
    return open.filter((i) => refused.has(i.spec));
  }
  // Without the watch's list, the gap's own words name the item
  return /was not applied/.test(g.what)
    ? [...open]
    : open.filter((i) => g.what.includes(`stopped at ${i.spec}:`));
};

/** The gaps of a stopped apply list */
export const stoppedGaps = (m: Pick<Model, 'gaps'>): QueueGap[] =>
  m.gaps.filter((g) => isRealGap(g) && g.kind === 'apply-stopped');

/** One open line of a ticket's hand-offs: a checklist item, or an item of its apply list */
export type HandoffLine =
  { kind: 'handoff'; text: string } | { kind: 'apply'; item: ApplyItem };

/** The ticket's open hand-off lines without the apply items a stopped list holds up */
export const handoffLines = (
  m: Pick<Model, 'handoffs' | 'apply' | 'watch'>,
  ticket: string,
  stopped: readonly QueueGap[]
): HandoffLine[] => {
  const items = m.handoffs.find((x) => x.ticket === ticket)?.items ?? [];
  const open = openApply(m.apply.get(ticket) ?? []);
  const stuck = new Set(
    stopped
      .filter((g) => g.ticket === ticket)
      .flatMap((g) => stuckItems(m, g, open))
  );
  return [
    ...items.map((text): HandoffLine => ({ kind: 'handoff', text })),
    ...open
      .filter((i) => !stuck.has(i))
      .map((item): HandoffLine => ({ kind: 'apply', item }))
  ];
};

const openHandoffs = (
  m: Pick<Model, 'handoffs' | 'apply' | 'watch'>,
  ticket: string,
  stopped: readonly QueueGap[]
): number => handoffLines(m, ticket, stopped).length;

/** The known parts of a row's second line, joined; null when none is known */
const joinParts = (
  parts: readonly (string | false | null | undefined)[]
): string | null => parts.filter(Boolean).join(' · ') || null;

/** Blockers as one phrase; each keeps its own words, so none holds the ` · ` that separates the parts of a line */
const blockerWords = (bs: readonly Blocker[] | undefined): string =>
  (bs ?? [])
    .map((b) => (b.pr ? `${b.ticket} PR ${b.pr}` : b.ticket))
    .join(', ');

/** The second line of a review row: the PR, the steps due, the protected path, the checks, what holds it */
const reviewDetail = (
  r: WaitRow,
  entry: WatchEntry | null,
  blockers: string
): string | null => {
  const paths =
    r.reviewRequired || isRulesetHeld(r.held) ? (r.reviewPaths ?? []) : [];
  const ci = ciOf(entry ?? undefined);
  return joinParts([
    r.pr !== null && `PR #${r.pr}`,
    r.before.length > 0 &&
      `${plural(r.before.length, 'step', 'steps')} before the merge: ${r.before.join(', ')}`,
    paths.length > 0 &&
      `kernel path ${paths[0]}${paths.length > 1 ? `, +${paths.length - 1} more` : ''}`,
    ci && `checks ${ci}`,
    r.approved && 'approved on GitHub',
    r.held !== null && !isRulesetHeld(r.held) && `held: ${r.held}`,
    blockers && `after ${blockers}`,
    r.wait
  ]);
};

/** The second line of a stopped apply list: the refused item's note and the items left after it */
const stoppedDetail = (m: Pick<Model, 'watch'>, g: QueueGap): string | null => {
  const list = m.watch.get(g.ticket)?.entry.apply;
  if (!list) return g.what;
  if (list.invalid !== null) return `invalid list: ${list.invalid}`;
  const at = list.items.findIndex((i) => i.status === 'refused');
  if (at < 0) return g.what;
  const left = list.items
    .slice(at + 1)
    .filter((i) => i.status === 'pending').length;
  return joinParts([
    list.items[at].outcome || g.what,
    left > 0 && `${plural(left, 'item', 'items')} left after it`
  ]);
};

/** The second line of a waiting or watching row that maps straight onto a loop kind */
const rowDetail = (
  m: Pick<
    Model,
    'apply' | 'gateKinds' | 'blockers' | 'heldApprovals' | 'handoffs' | 'watch'
  >,
  details: ReadonlyMap<string, Detail>,
  r: WaitRow,
  kind: RowLoopKind,
  stopped: readonly QueueGap[]
): string | null => {
  const blockers = blockerWords(m.blockers.get(r.id));
  const after = blockers && `after ${blockers}`;
  const pr = r.pr !== null && `PR #${r.pr}`;
  switch (kind) {
    case 'handoff': {
      // The apply items a stopped list holds up are the apply-stopped loop's
      const lines = handoffLines(m, r.id, stopped);
      const apply = lines.flatMap((l) => (l.kind === 'apply' ? [l.item] : []));
      return joinParts([
        `${lines.length} open`,
        apply.length > 0 &&
          (apply.every((i) => i.afterDeploy)
            ? 'due after deploy'
            : 'due after merge')
      ]);
    }
    case 'plan': {
      const steps = details.get(r.id)?.steps ?? 0;
      return joinParts([
        pr,
        steps > 0 ? plural(steps, 'step', 'steps') : 'plan ready',
        after
      ]);
    }
    case 'question': {
      const gate = m.gateKinds.get(r.id);
      return joinParts([
        pr,
        gate ? `gate: ${gate}` : 'needs your answer',
        after
      ]);
    }
    case 'request': {
      const items = r.request?.items ?? [];
      return joinParts([
        items.length === 1
          ? items[0].action
          : items.length > 1
            ? `${plural(items.length, 'ask', 'asks')}: ${items.map((x) => x.action).join(', ')}`
            : r.request?.why,
        after
      ]);
    }
    case 'label':
      return joinParts([pr, 'ready for agent:ready']);
    case 'approved': {
      const held =
        m.heldApprovals.find((h) => h.ticket === r.id)?.blockers ?? [];
      return `→ closes when ${blockerWords(held)} ${held.length === 1 ? 'is' : 'are'} done`;
    }
  }
};

/** A host's image deploy, from the phase of its record: a rollback or a stuck deploy is watched for a day, then broken; ok and checking are no loop */
const imageGroup = (
  phase: DeployState['phase'],
  at: string | null,
  now: Date
): LoopGroup | null => {
  if (phase !== 'rolled-back' && phase !== 'stuck') return null;
  return at !== null && now.getTime() - Date.parse(at) >= DEPLOY_WATCH_MS
    ? 'broken'
    : 'watching';
};

const withReason = (text: string, reason: string | null): string =>
  reason ? `${text}: ${reason}` : text;

/** The deploys of every host that has one: its agent image, its desk image and the NUC's apply of main */
const hostLoops = (m: Pick<Model, 'runs'>, now: Date): Loop[] =>
  (m.runs?.deploys ?? []).flatMap((r): Loop[] => {
    const deploy = parseDeploy(r.deploy);
    if (!deploy) return [];
    const loop = (
      found: HostDeploy,
      group: LoopGroup,
      since: string | null,
      why: string
    ): Loop => ({
      id: `deploy:${r.host}:${found.image}`,
      kind: 'deploy-failed',
      group,
      ticket: null,
      since,
      title: null,
      why,
      detail: null,
      action: null,
      deploy: found
    });
    const agent = imageGroup(deploy.phase, deploy.at, now);
    const desk = deploy.desk
      ? imageGroup(deploy.desk.phase, deploy.desk.at, now)
      : null;
    return [
      ...(agent
        ? [
            loop(
              {
                image: 'agent',
                phase: deploy.phase === 'stuck' ? 'stuck' : 'rolled-back'
              },
              agent,
              deploy.at,
              withReason(
                `${r.host}'s agent image ${deploy.phase === 'stuck' ? 'is stuck' : 'rolled back'}`,
                deploy.reason
              )
            )
          ]
        : []),
      ...(desk && deploy.desk
        ? [
            loop(
              {
                image: 'desk',
                phase: deploy.desk.phase === 'stuck' ? 'stuck' : 'rolled-back'
              },
              desk,
              deploy.desk.at,
              withReason(
                `${r.host}'s desk image ${deploy.desk.phase === 'stuck' ? 'is stuck' : 'rolled back'}`,
                deploy.desk.reason
              )
            )
          ]
        : []),
      // The NUC does not retry its apply until main changes
      ...(deploy.nuc?.phase === 'failed'
        ? [
            loop(
              { image: 'nuc', phase: 'failed' },
              'broken',
              deploy.nuc.at,
              withReason(`${r.host}'s apply of main failed`, deploy.nuc.reason)
            )
          ]
        : [])
    ];
  });

/** The deploy loops of the tenants' own deploy problems, which the Sites view holds and the model does not */
export const siteLoops = (sites: readonly SiteProblem[]): Loop[] =>
  sites.flatMap((p): Loop[] =>
    p.kind === 'deploy' || p.kind === 'deploy-behind'
      ? [
          {
            id: `deploy:site:${p.key}`,
            kind: 'deploy-failed',
            group: 'watching',
            ticket: null,
            since: null,
            title: null,
            why: p.title,
            detail: null,
            action: null
          }
        ]
      : []
  );

/** A short word for each kind of loop */
export const LOOP_KIND_TEXT: Record<LoopKind, string> = {
  'apply-stopped': 'Apply stopped',
  'before-merge': 'Before merge',
  'after-merge': 'After merge',
  handoff: 'Hand-off',
  'deploy-failed': 'Deploy',
  'merge-queue': 'Merge queue',
  gap: 'Gap',
  'command-refused': 'Refused',
  review: 'Review',
  plan: 'Plan',
  question: 'Question',
  label: 'Label',
  request: 'Request',
  approved: 'Approved'
};

/** The groups in the order a list shows them */
export const LOOP_GROUPS: readonly LoopGroup[] = [
  'broken',
  'waiting',
  'watching'
];

/** What the Loops tab's filters ask for; `any` keeps every group or kind */
export type LoopFilter = { group: LoopGroup | 'any'; kind: LoopKind | 'any' };

export const NO_LOOP_FILTER: LoopFilter = { group: 'any', kind: 'any' };

/** The filter as it applies to the loops open now: a group or kind whose last loop closed falls back to any, so the list never stands blank */
export const liveLoopFilter = (
  loops: readonly Loop[],
  { group, kind }: LoopFilter
): LoopFilter => ({
  group:
    group === 'any' || loops.some((l) => l.group === group) ? group : 'any',
  kind: kind === 'any' || loops.some((l) => l.kind === kind) ? kind : 'any'
});

/** The loops the filter keeps, broken first, then waiting, then watching, each oldest first with the undated last */
export const loopRows = (
  loops: readonly Loop[],
  { group, kind }: LoopFilter
): Loop[] => {
  const time = (l: Loop): number => {
    const at = l.since === null ? NaN : Date.parse(l.since);
    return Number.isNaN(at) ? Infinity : at;
  };
  return loops
    .filter(
      (l) =>
        (group === 'any' || l.group === group) &&
        (kind === 'any' || l.kind === kind)
    )
    .map((l, i) => ({ l, i }))
    .sort(
      (a, b) =>
        LOOP_GROUPS.indexOf(a.l.group) - LOOP_GROUPS.indexOf(b.l.group) ||
        (time(a.l) === time(b.l) ? 0 : time(a.l) < time(b.l) ? -1 : 1) ||
        a.i - b.i
    )
    .map(({ l }) => l);
};

/** The kinds the loops carry, in the order they first appear */
export const loopKinds = (loops: readonly Loop[]): LoopKind[] => [
  ...new Set(loops.map((l) => l.kind))
];

/** `n left` of a `merge checks` pick's detail; 0 when it does not say */
const checksLeft = (detail: string | null | undefined): number =>
  Number(/^(\d+) left/.exec(detail ?? '')?.[1] ?? 0);

/**
 * Every loop open now, broken first, then waiting, then watching, each group in its source's order.
 * `sites` are the tenants' problems from the Sites view; the model holds none. `waits` are the page's
 * wait rows when it has them already
 */
export const loopsOf = (
  m: Model,
  details: ReadonlyMap<string, Detail>,
  now: Date,
  sites: readonly SiteProblem[] = [],
  waits: readonly WaitRow[] = waitRows(m, details, now)
): Loop[] => {
  const broken: Loop[] = [];
  const waiting: Loop[] = [];
  const watching: Loop[] = [];
  const stopped = stoppedGaps(m);
  const titleOf = (id: string): string | null => m.get(id).title || null;

  // The stopped list comes from the gap itself: a ticket another row lists has no gap row
  for (const g of stopped)
    broken.push({
      id: `apply-stopped:${g.ticket}`,
      kind: 'apply-stopped',
      group: 'broken',
      ticket: g.ticket,
      since: g.since ?? null,
      title: titleOf(g.ticket) ?? (g.title || null),
      why: g.what,
      detail: stoppedDetail(m, g),
      // A retry already asked for waits for the scheduler, so it offers no second; nor does a list the
      // scheduler refuses to retry (invalid, or retried 3 times)
      action:
        g.retry === false || m.applyRetries.get(g.ticket)?.state === 'pending'
          ? null
          : { kind: 'apply-retry', label: 'Retry apply', target: g.ticket }
    });

  const needs = needsRowsOf(waits);
  waits.forEach((r, i) => {
    // A snoozed row sleeps until it changes; the Loops tab lists it apart, with its Wake
    if (r.settled !== null || r.snoozed || r.gap?.kind === 'apply-stopped')
      return;
    const n = needs[i];
    const at = { since: r.gateAt, action: n.action };
    if (r.kind === 'gap' || r.kind === 'cleanup') {
      const why = r.gap?.what ?? n.sub;
      broken.push({
        id: `gap:${r.id}`,
        kind: 'gap',
        group: 'broken',
        ticket: r.kind === 'gap' ? r.id : null,
        title: r.title || null,
        why,
        detail: why || null,
        ...at
      });
      return;
    }
    if (r.kind === 'review') {
      const steps = r.before.length > 0;
      waiting.push({
        id: `${steps ? 'before-merge' : 'review'}:${r.id}`,
        kind: steps ? 'before-merge' : 'review',
        group: 'waiting',
        ticket: r.id,
        title: r.title || null,
        why: steps
          ? `${plural(r.before.length, 'step', 'steps')} before the merge: ${r.before.join(', ')}`
          : n.sub,
        detail: reviewDetail(
          r,
          watchedPr(m, { ticket: r.id, pr: r.pr })?.entry ?? null,
          blockerWords(m.blockers.get(r.id))
        ),
        ...at
      });
      return;
    }
    // The apply items a stopped list holds up are the apply-stopped loop's
    // only on a ticket with a stopped list; any other hand-off row keeps its own line
    const open =
      r.kind === 'hand-offs' && stopped.some((g) => g.ticket === r.id)
        ? openHandoffs(m, r.id, stopped)
        : null;
    if (open === 0) return;
    const kind = ROW_KIND[r.kind];
    (r.kind === 'approved' ? watching : waiting).push({
      id: `${kind}:${r.id}`,
      kind,
      group: r.kind === 'approved' ? 'watching' : 'waiting',
      ticket: r.id,
      title: r.title || null,
      why: open === null ? n.sub : `${open} open`,
      detail: rowDetail(m, details, r, kind, stopped),
      ...at
    });
  });

  // A merged PR's checks the agent still has to make, from the queue's `merge checks` picks
  for (const x of m.next) {
    if (x.reason !== 'merge checks') continue;
    const left = checksLeft(x.detail);
    watching.push({
      id: `after-merge:${x.ticket}`,
      kind: 'after-merge',
      group: 'watching',
      ticket: x.ticket,
      since: m.watch.get(x.ticket)?.entry.mergedAt ?? null,
      title: titleOf(x.ticket),
      why:
        left > 0
          ? `${plural(left, 'check', 'checks')} after the merge`
          : 'checks after the merge',
      detail:
        left > 0
          ? `→ closes when ${plural(left, 'check', 'checks')} after the merge ${left === 1 ? 'is' : 'are'} done`
          : '→ closes when the checks after the merge are done',
      action: null
    });
  }

  for (const [ticket, { entry }] of m.watch) {
    const failed =
      entry.state === 'merged'
        ? (entry.live?.targets.filter((t) => t.state === 'failed') ?? [])
        : [];
    if (failed.length > 0)
      broken.push({
        id: `deploy-failed:${ticket}`,
        kind: 'deploy-failed',
        group: 'broken',
        ticket,
        since: entry.live?.at ?? null,
        title: titleOf(ticket),
        why: `deploy failed: ${failed.map((t) => t.target).join(', ')}`,
        detail: failed
          .map((t) => (t.reason ? `${t.target}: ${t.reason}` : t.target))
          .join(' · '),
        action: null
      });
    const queue = entry.mergeQueue;
    // A drop the watch retries is the agent's; one it handed over waits for you
    if (
      queue?.held != null &&
      entry.state !== 'merged' &&
      entry.state !== 'closed' &&
      entry.state !== 'queued'
    )
      broken.push({
        id: `merge-queue:${ticket}`,
        kind: 'merge-queue',
        group: 'broken',
        ticket,
        since: queue.at,
        title: titleOf(ticket),
        why: `the merge queue dropped PR #${entry.pr}: ${queue.reason}`,
        detail: joinParts([
          `PR #${entry.pr}`,
          `dropped by the merge queue: ${queue.reason}`,
          queue.held && `handed over: ${queue.held}`
        ]),
        action: null
      });
  }

  for (const l of hostLoops(m, now))
    (l.group === 'broken' ? broken : watching).push(l);
  watching.push(...siteLoops(sites));

  const refused = (
    entries: ReadonlyMap<string, PrCommandState>,
    ticketOf: (key: string) => string | null
  ) => {
    for (const [key, s] of entries) {
      if (s.state !== 'refused' || m.dismissedCommands.has(s.id)) continue;
      const ticket = ticketOf(key);
      broken.push({
        id: `command-refused:${key}`,
        kind: 'command-refused',
        group: 'broken',
        ticket,
        since: null,
        title: ticket === null ? null : titleOf(ticket),
        why: s.note,
        // A platform command has no ticket line, so the note is its one line
        detail: ticket === null ? null : s.note,
        // Resend where sending again is safe, else Dismiss; the target is the refused row's id
        action: isResendable(s.kind)
          ? { kind: 'resend', label: 'Resend', target: String(s.id) }
          : {
              kind: 'command-dismiss',
              label: 'Dismiss',
              target: String(s.id)
            }
      });
    }
  };
  // A PR command's key starts with its ticket
  refused(m.prCommands, (key) => key.split(' ')[0]);
  refused(m.platformCommands, () => null);

  return [...broken, ...waiting, ...watching];
};
