import type { ReviewFinding } from '@codeware/shared/util/agent-review';

import { waitName } from '../constants';
import { seenAgo, tidy, usd } from '../format';
import type { DismissedGap } from '../gaps';
import { type Model, prOf } from '../model';
import type { ApplyItem } from '../parsers';
import type { DeskState } from '../state';
import type { PlanStep, PrRef, QueueGap, WatchEntry } from '../types';

import { type NeedsRow, needsRowsOf } from './overview';
import { type PrTone, livePr, prTone, queuePr } from './pr';
import {
  NEEDS_KIND_TEXT,
  type StatusTone,
  statusTone,
  waitsText
} from './queue';
import { findingsByTicket } from './review';
import { type TicketRelative, type TicketTree, ticketState } from './ticket';
import { stateName, stateTone } from './tree';
import { type WaitRow, fixCommand, mergeBlocker } from './waiting';

// What the Queue page's pane says of one ticket, from what the desk holds of it (`ticketState`). Pure.

/** One line of "Where it stands"; `tone` colours a state that is good, wanting attention or failing */
export type Stand = { label: string; value: string; tone?: StatusTone };

export type PaneView = {
  id: string;
  /** The desk holds nothing but the id */
  known: boolean;
  title: string;
  /** The ticket's Linear URL */
  url: string;
  status: { label: string; tone: StatusTone } | null;
  pr: { number: PrRef; tone: PrTone } | null;
  /** The ticket's Needs you row, for the button that settles it */
  needs: NeedsRow | null;
  stands: Stand[];
  steps: PlanStep[];
  /** The agent's newest comment, trimmed; null before it is read or when it wrote none */
  note: { text: string; at: string } | null;
  /** The note has been looked for: it is null because there is none, not because it is on its way */
  noteRead: boolean;
  /** The last read of the note failed */
  noteFailed: boolean;
  /** The ticket's Linear labels, without the `agent:` prefix */
  labels: string[];
  /** The review's findings on the ticket that nobody dismissed */
  findings: ReviewFinding[];
  /** The hand-off items still unticked */
  handoffs: string[];
  /** The open steps due before the merge, from the ticket's Needs you row */
  before: readonly string[];
  apply: ApplyRow[];
  /** The ticket is Done: its PR merged, so an open hand-off or Apply line can be dropped */
  done: boolean;
  /** When Linear closed the ticket, ISO */
  completedAt: string | null;
  gaps: GapRow[];
  candidates: GapRow[];
  /** The ticket's gaps a dismissal names; they are in neither list above */
  dismissedGaps: DismissedGap[];
  spend: { total: string; split: string } | null;
  /** The parent, sub-issues and siblings from the queue's tree; null when the ticket is in none */
  relatives: Relatives | null;
  /** The newest events from Linear and the PR, newest first */
  history: HistoryRow[];
};

/** A ticket next to this one in the tree, with its state's badge when the tree says */
export type RelativeRow = {
  id: string;
  title: string;
  state: { label: string; tone: StatusTone } | null;
};

export type Relatives = {
  parent: RelativeRow | null;
  children: RelativeRow[];
  siblings: RelativeRow[];
  /** The scheduler cut the children short */
  truncated: boolean;
};

/** One event of the ticket's history; `at` in ms */
export type HistoryRow = {
  at: number;
  text: string;
  source: 'Linear' | 'GitHub';
};

/** One Apply list line in its state: `label` and `tone` for the badge, `note` for the rest of its outcome */
export type ApplyRow = {
  item: ApplyItem;
  label: string;
  tone: StatusTone;
  note: string | null;
};

/** A gap or a candidate of the audit, as the line it reads as */
export type GapRow = {
  id: string;
  kind: string;
  text: string;
  /** The command the fix names, for the Copy button; null without one */
  command: string | null;
};

/** Linear's priority values by name */
const PRIORITY: ReadonlyMap<number, string> = new Map([
  [1, 'Urgent'],
  [2, 'High'],
  [3, 'Medium'],
  [4, 'Low'],
  [0, 'None']
]);

/** An Apply item's badge text and tone, and the rest of its outcome */
export const applyRow = (a: ApplyItem): ApplyRow => {
  if (a.checked)
    return { item: a, label: 'applied', tone: 'ok', note: a.outcome };
  if (a.dropped)
    return { item: a, label: 'dropped', tone: 'muted', note: a.outcome };
  if (a.outcome?.startsWith('refused:'))
    return {
      item: a,
      label: 'refused',
      tone: 'bad',
      note: a.outcome.slice('refused:'.length).trim()
    };
  if (a.afterDeploy)
    return {
      item: a,
      label: 'waiting for deploy',
      tone: 'muted',
      note: a.outcome
    };
  return { item: a, label: 'pending', tone: 'warn', note: a.outcome };
};

const relativeRow = (r: TicketRelative): RelativeRow => {
  const label = stateName(r.state);
  return {
    id: r.id,
    title: r.title,
    state: label ? { label, tone: stateTone(r.state) } : null
  };
};

/** Null too for a root without sub-issues, unless the scheduler cut them short: there is nobody to name */
const relativesOf = (tree: TicketTree | null): Relatives | null =>
  tree &&
  (tree.parent ||
    tree.children.length ||
    tree.siblings.length ||
    tree.truncated)
    ? {
        parent: tree.parent ? relativeRow(tree.parent) : null,
        children: tree.children.map(relativeRow),
        siblings: tree.siblings.map(relativeRow),
        truncated: tree.truncated
      }
    : null;

/** The fix with its command span said as "the command below", where the pane shows the command with Copy */
const gapRow = (g: QueueGap): GapRow => {
  const command = fixCommand(g.fix);
  const fix = command ? g.fix.replace(/`[^`]+`/, 'the command below') : g.fix;
  return { id: g.id, kind: g.kind, text: `${g.what}. ${fix}.`, command };
};

/** How much of the agent's comment the pane quotes */
export const NOTE_CHARS = 280;

/** A comment as a short plain line: the bold and the line breaks gone, cut at a word */
export const trimNote = (body: string): string => {
  const flat = tidy(body.replace(/\*\*/g, '')).replace(/\s+/g, ' ').trim();
  if (flat.length <= NOTE_CHARS) return flat;
  const cut = flat.slice(0, NOTE_CHARS);
  return (
    cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : NOTE_CHARS) +
    '…'
  );
};

const COPILOT: Record<'none' | 'requested' | 'reviewed', Stand> = {
  none: { label: 'Copilot', value: 'not asked', tone: 'muted' },
  requested: { label: 'Copilot', value: 'asked', tone: 'warn' },
  reviewed: { label: 'Copilot', value: 'reviewed', tone: 'ok' }
};

const ciStand = (ci: string | null): Stand =>
  ci === null
    ? { label: 'Checks', value: 'no data yet', tone: 'muted' }
    : ci === 'SUCCESS'
      ? { label: 'Checks', value: 'passing', tone: 'ok' }
      : /fail|error|timed_out/i.test(ci)
        ? { label: 'Checks', value: ci.toLowerCase(), tone: 'bad' }
        : { label: 'Checks', value: ci.toLowerCase(), tone: 'warn' };

/** What the watch says of a PR's checks, Copilot and threads; the pane and the Focus card's PR line */
export const prStands = (entry: WatchEntry): Stand[] => {
  const threads = entry.threads ?? entry.unresolved;
  return [
    ciStand(entry.ci),
    ...(entry.copilot === null ? [] : [COPILOT[entry.copilot]]),
    {
      label: 'Threads',
      value: `${threads} unresolved`,
      tone: threads > 0 ? 'warn' : 'ok'
    }
  ];
};

/** Who it waits on and for what: the Needs you row, else the queue's, else the agent's own work */
const waitsOn = (
  t: ReturnType<typeof ticketState>,
  needs: NeedsRow | null
): Stand => {
  const label = 'Waits on';
  const q = t.queue;
  if (needs)
    return {
      label,
      value:
        needs.action.kind === 'open'
          ? `you · ${NEEDS_KIND_TEXT[needs.kind].toLowerCase()}`
          : `you · ${needs.action.label}`,
      tone: 'warn'
    };
  if (q?.toLabel) return { label, value: 'you · agent:ready', tone: 'warn' };
  if (q?.parked)
    return {
      label,
      value: waitName(q.parked.wait) || q.parked.wait || 'a wait',
      tone: 'muted'
    };
  if (t.session)
    return { label, value: `the agent · ${t.session.state}`, tone: 'muted' };
  if (q?.next)
    return {
      label,
      value:
        q.next.waitsFor?.kind === 'blocker'
          ? `the agent · ${waitsText(q.next.waitsFor)}`
          : `the agent · next, ${q.next.reason ?? 'queued'}`,
      tone: 'muted'
    };
  return { label, value: 'nothing', tone: 'muted' };
};

/** Everything the pane shows of a ticket; `waits` are the wait rows already worked out */
export const paneOf = (
  m: Model,
  state: DeskState,
  id: string,
  now: Date,
  waits: readonly WaitRow[]
): PaneView => {
  const t = ticketState(m, state, id);
  const needs = m.runs
    ? (needsRowsOf(waits).find((r) => r.ticket === id) ?? null)
    : null;
  const known = prOf(state.details, id, queuePr(m, id));
  const live = livePr(m, state.details, { ticket: id, pr: known });
  const entry = t.pr?.entry;
  const heldBy =
    m.guard?.held.find((h) => h.ticket === id)?.reason ??
    m.prs.find((x) => x.ticket === id)?.held ??
    null;

  const stands: Stand[] = [waitsOn(t, needs)];
  if (entry) {
    stands.push(...prStands(entry));
    const blocker = mergeBlocker(entry);
    stands.push({
      label: 'Merge',
      value: blocker ?? 'mergeable',
      tone: blocker === null ? 'ok' : 'warn'
    });
  }
  if (heldBy) stands.push({ label: 'Hold', value: heldBy, tone: 'warn' });
  const blockers = t.queue?.blockedBy ?? [];
  stands.push({
    label: 'Blockers',
    value: blockers.length ? blockers.join(', ') : 'none',
    tone: blockers.length ? 'warn' : 'muted'
  });
  if (t.linear) {
    stands.push({
      label: 'Priority',
      value: PRIORITY.get(t.linear.priority) ?? 'None',
      tone: 'muted'
    });
    stands.push({
      label: 'Updated',
      value: seenAgo(t.linear.updatedAt, now),
      tone: 'muted'
    });
  }
  if (t.snooze)
    stands.push({
      label: 'Snoozed',
      value: `on ${t.snooze.kind}, ${seenAgo(t.snooze.at, now)}`,
      tone: 'muted'
    });
  // A discarded idea's last comment says why
  const reason = state.ideaReasons.get(id);
  if (reason) stands.push({ label: 'Discarded', value: reason, tone: 'muted' });
  if (t.session)
    stands.push({
      label: 'Session',
      value: [t.session.host, t.session.state, t.session.detail]
        .filter(Boolean)
        .join(' · ')
    });

  const note = state.agentNotes.get(id);
  return {
    id,
    known: t.known,
    title: t.linear?.title ?? m.get(id).title,
    url: t.url,
    status: t.linear
      ? {
          label: t.linear.status.name,
          tone: statusTone(t.linear.status.name)
        }
      : null,
    pr:
      live.n === null
        ? null
        : {
            number: live.n,
            tone: live.live ? prTone(live.live.state) : 'neutral'
          },
    needs,
    stands,
    steps: state.details.get(id)?.stepList ?? [],
    note: note ? { text: trimNote(note.body), at: note.at } : null,
    noteRead: note !== undefined,
    noteFailed: state.errors.has('note:' + id),
    labels: (t.linear?.labels ?? []).map((l) => l.replace(/^agent:/, '')),
    findings:
      findingsByTicket(state.data.reviews, state.data.dismissals).get(id) ?? [],
    handoffs: t.queue?.handoffs ?? [],
    before: m.prs.find((x) => x.ticket === id)?.before ?? [],
    apply: (t.queue?.apply ?? []).map(applyRow),
    done: t.linear?.status.type === 'completed',
    completedAt: t.linear?.completedAt ?? null,
    gaps: (t.gaps ?? []).map(gapRow),
    candidates: (t.candidates ?? []).map(gapRow),
    dismissedGaps: m.dismissedGaps.filter((d) => d.gap.ticket === id),
    spend: t.spend
      ? {
          total: usd(t.spend.total, 2),
          split: `planning ${usd(t.spend.planning, 2)} · orchestrating ${usd(t.spend.orchestrating, 2)} · implementing ${usd(t.spend.implementing, 2)}${t.spend.chat > 0 ? ` · chat ${usd(t.spend.chat, 2)}` : ''}`
        }
      : null,
    relatives: relativesOf(t.tree),
    history: (t.activity ?? []).map((e) => ({
      at: e.at,
      text: e.text,
      source: e.source === 'github' ? 'GitHub' : 'Linear'
    }))
  };
};
