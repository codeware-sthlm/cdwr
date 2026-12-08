import type { Issue } from '../linear';

import { isClosed } from './constants';
import type { QueueNext, QueueRequestItem, QueueView } from './types';

// The queue view is the scheduler's snapshot; the issue lists are live. An entry that a live change
// made after the snapshot contradicts is left out until the next view, so a ticket doesn't show in
// its old place and its new one. Unknown is no contradiction: an entry stays unless the live issue
// says otherwise.

export type LiveIssue = Pick<Issue, 'labels' | 'statusType' | 'updatedAt'>;

export type Live = {
  /** The live issue; undefined when no list holds it */
  issue: (id: string) => LiveIssue | undefined;
  /** The ticket's Next line; null without one, undefined until its details load */
  nextLine: (id: string) => string | null | undefined;
};

/** True when the live issue contradicts the entry */
type Rule = (i: LiveIssue, id: string, live: Live) => boolean;

/** Closed, or without any of the labels the entry needs */
const unless =
  (...labels: string[]): Rule =>
  (i) =>
    isClosed(i.statusType) || !labels.some((l) => i.labels.includes(l));

const notWorking = unless('agent:working');
const notReady = unless('agent:ready');
const notPlanned = unless('agent:planned');
const notReview = unless('agent:review');
const notAnswered = unless('agent:needs-input');
const notWorkingOrReview = unless('agent:working', 'agent:review');
const notAnsweredOrPlanned = unless('agent:needs-input', 'agent:planned');
const notReadyOrPlanned = unless('agent:ready', 'agent:planned');

/** A Next line that is still a wait marker; Linear keeps it in its code span */
const isWaiting = (line: string): boolean => /^`?\s*Waiting:/.test(line.trim());

const parked: Rule = (i, id, live) => {
  if (notWorkingOrReview(i, id, live)) return true;
  const line = live.nextLine(id);
  return typeof line === 'string' && !isWaiting(line);
};

const NEXT: ReadonlyMap<string, Rule> = new Map([
  ['resume', notWorking],
  ['take over', notWorking],
  ['parked wait resolved', parked],
  ['answered', notAnswered],
  ['review feedback', notReview],
  ['conflicts with main', notReview],
  ['merge queue failed', notReview],
  // Done is what the entry expects; a cancel or a reopen contradicts it
  ['merged comment', (i) => i.statusType !== 'completed'],
  ['merge checks', (i) => i.statusType !== 'completed'],
  ['plan approved', notPlanned],
  ['ready', notReady]
]);

/** A request item is moot once the live target shows it done, as `requests` in watch.jq reads it */
const done =
  (item: QueueRequestItem): Rule =>
  (i) =>
    isClosed(i.statusType) ||
    i.labels.includes('agent:working') ||
    i.labels.includes('agent:review') ||
    (item.kind === 'label' &&
      // The queue promotes a planned ticket's agent:ready to agent:planned
      (i.labels.includes('agent:planned') ||
        (item.label !== null && i.labels.includes(item.label))));

/** The view without the `next`, `parked`, held and open-PR entries a later live change contradicts */
export const reconcileView = (view: QueueView, live: Live): QueueView => {
  const at = view.at ? Date.parse(view.at) : NaN;
  if (Number.isNaN(at)) return view;
  const stays = (id: string, rule: Rule | undefined): boolean => {
    const i = live.issue(id);
    // A live issue no newer than the view can't overrule it
    if (!i || !rule || !(Date.parse(i.updatedAt) > at)) return true;
    return !rule(i, id, live);
  };
  // A blocker closed since the view no longer holds the item; with none left it can start
  const unheld = (x: QueueNext): QueueNext => {
    const w = x.waitsFor;
    if (w?.kind !== 'blocker') return x;
    const tickets = w.tickets.filter((id) => {
      const i = live.issue(id);
      return !(i && isClosed(i.statusType) && Date.parse(i.updatedAt) > at);
    });
    if (tickets.length === w.tickets.length) return x;
    const { waitsFor: _held, ...rest } = x;
    return tickets.length
      ? { ...x, waitsFor: { kind: 'blocker', tickets } }
      : rest;
  };
  return {
    ...view,
    next: view.next
      .filter((x) =>
        stays(x.ticket, x.reason === undefined ? undefined : NEXT.get(x.reason))
      )
      .map(unheld),
    parked: view.parked.filter((p) => stays(p.ticket, parked)),
    requests: view.requests.flatMap((r) => {
      const items = r.items.filter(
        (x) => x.kind === 'do' || x.target === null || stays(x.target, done(x))
      );
      return items.length ? [{ ...r, items }] : [];
    }),
    blocked: view.blocked.filter((b) => stays(b.ticket, notAnsweredOrPlanned)),
    held: {
      ...view.held,
      tickets: view.held.tickets.filter((id) => stays(id, notReadyOrPlanned))
    },
    table: {
      ...view.table,
      // Hand-off entries are about closed tickets, and their items are already live
      after: view.table.after.filter(
        (x) => x.kind !== 'pr' || stays(x.ticket, notReview)
      )
    }
  };
};
