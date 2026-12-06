import { waitName } from '../constants';
import { seenAgo, tidy } from '../format';
import { type Model, prOf } from '../model';
import type { DeskState } from '../state';
import type { PlanStep, PrRef } from '../types';

import { type NeedsRow, needsRowsOf } from './overview';
import { type PrTone, livePr, prTone, queuePr } from './pr';
import { NEEDS_KIND_TEXT, type StatusTone, statusTone } from './queue';
import { ticketState } from './ticket';
import { type WaitRow, mergeBlocker } from './waiting';

// What the Queue page's pane says of one ticket, from the state the Ticket sheet reads. Pure.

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
      value: `the agent · next, ${q.next.reason ?? 'queued'}`,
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
    stands.push(ciStand(entry.ci));
    if (entry.copilot !== null) stands.push(COPILOT[entry.copilot]);
    stands.push({
      label: 'Threads',
      value: `${entry.threads ?? entry.unresolved} unresolved`,
      tone: (entry.threads ?? entry.unresolved) > 0 ? 'warn' : 'ok'
    });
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
  for (const g of [...(t.gaps ?? []), ...(t.candidates ?? [])])
    stands.push({ label: 'Gap', value: `${g.kind}: ${g.what}`, tone: 'warn' });
  if (t.snooze)
    stands.push({
      label: 'Snoozed',
      value: `on ${t.snooze.kind}, ${seenAgo(t.snooze.at, now)}`,
      tone: 'muted'
    });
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
    noteFailed: state.errors.has('note:' + id)
  };
};
