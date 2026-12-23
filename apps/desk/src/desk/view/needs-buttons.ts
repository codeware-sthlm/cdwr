import { prCommandKey } from '../commands';
import { CONFIRM_MS, GH_PR } from '../constants';
import type { Model, WatchRef } from '../model';
import type { DeskState } from '../state';

import { isTicketId } from './ids';
import type { NeedsAction, NeedsRow } from './overview';
import type { DiscardWord } from './reel';
import {
  awaitsWatch,
  copilotView,
  labelState,
  mergeBlocker,
  whyNot
} from './waiting';

// What a Needs you row's button and menu say and do, from the wait rows. Pure.

/** What a press does: send the PR's merge or Copilot request, snooze, wake or label the ticket, accept or decline an idea, open a URL in a new tab, or open the ticket's pane */
export type Press =
  | { kind: 'merge'; ticket: string; host: string; pr: number }
  | { kind: 'copilot'; ticket: string; host: string; pr: number }
  | {
      kind: 'snooze';
      ticket: string;
      snooze: { kind: string; eventAt: string | null };
    }
  | { kind: 'wake'; ticket: string }
  | { kind: 'gap-dismiss'; gap: string; note: string }
  | { kind: 'gap-restore'; gap: string }
  | { kind: 'label'; ticket: string }
  | { kind: 'idea-accept'; ticket: string }
  | { kind: 'idea-decline'; ticket: string; word: DiscardWord }
  | { kind: 'url'; url: string }
  | { kind: 'ticket'; ticket: string };

export type RowButton = {
  label: string;
  press: Press;
  disabled: boolean;
  /** Why it is disabled, or what it will do */
  title?: string;
};

/** The ticket's pane where the row is one ticket; its Linear page for a row that covers several */
const openPress = (row: NeedsRow, target: string): Press =>
  isTicketId(row.ticket)
    ? { kind: 'ticket', ticket: row.ticket }
    : { kind: 'url', url: target };

const link = (label: string, target: string): RowButton => ({
  label,
  press: { kind: 'url', url: target },
  disabled: false
});

/** The Merge button, asking to confirm first; Open where the watch holds no live PR to merge */
/** The watch's hold of the row's PR while it is open; the watch is keyed by ticket and can still hold an older or a merged PR. The merge button and the Focus card's PR line read the same one */
export const watchedPr = (m: Model, row: NeedsRow): WatchRef | null => {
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

const mergeButton = (
  m: Model,
  state: DeskState,
  row: NeedsRow,
  now: number
): RowButton => {
  const open: RowButton = {
    label: 'Open',
    press: openPress(row, row.action.target),
    disabled: false
  };
  const watched = watchedPr(m, row);
  if (m.controls === null || !watched) return open;
  const { host, entry } = watched;
  const press: Press = {
    kind: 'merge',
    ticket: row.ticket,
    host,
    pr: entry.pr
  };
  const key = prCommandKey(row.ticket, entry.pr, 'merge');
  const sent = m.prCommands.get(key);
  if (state.controls.prSending.has(key) || sent?.state === 'pending')
    return { label: 'merging…', press, disabled: true };
  if (awaitsWatch(sent, entry))
    return { label: 'in the merge queue', press, disabled: true };
  const blocker = mergeBlocker(entry);
  if (blocker !== null)
    return { label: 'Merge', press, disabled: true, title: blocker };
  const asked = state.controls.mergeConfirm.get(row.ticket);
  return asked !== undefined && now - asked < CONFIRM_MS
    ? { label: 'Confirm merge', press, disabled: false }
    : { label: 'Merge', press, disabled: false };
};

/** The button that sets `agent:ready` on the ticket, asking to confirm first; Open without controls */
const labelButton = (
  m: Model,
  state: DeskState,
  row: NeedsRow,
  now: number
): RowButton => {
  const word = row.action.label;
  if (m.controls === null)
    return {
      label: 'Open',
      press: openPress(row, row.secondary?.target ?? row.action.target),
      disabled: false
    };
  const press: Press = { kind: 'label', ticket: row.ticket };
  const s = labelState(row.ticket, state.controls, now);
  if (s === 'labelling') return { label: 'labelling…', press, disabled: true };
  if (s === 'labelled')
    return {
      label: 'labelled',
      press,
      disabled: true,
      title: 'waiting for the queue'
    };
  if (s === 'confirming')
    return { label: `Confirm ${word}`, press, disabled: false };
  return {
    label: word,
    press,
    disabled: false,
    title: typeof s === 'object' ? s.note : undefined
  };
};

const buttonOf = (
  m: Model,
  state: DeskState,
  row: NeedsRow,
  action: NeedsAction,
  now: number
): RowButton => {
  switch (action.kind) {
    case 'merge':
      return mergeButton(m, state, row, now);
    case 'label':
      return labelButton(m, state, row, now);
    case 'approve':
    case 'answer':
      return link(action.label, action.target);
    case 'open':
      return action.label === 'Open'
        ? {
            label: 'Open',
            press: openPress(row, action.target),
            disabled: false
          }
        : link(action.label, action.target);
  }
};

/** A menu item: a button's label and press, with a rule above it when it starts the last group */
export type MenuItem = RowButton & { separated?: boolean };

/** The Request Copilot review item and the note on its last refusal; for a review row whose PR the watch holds, live, and nobody has asked yet */
const copilotItem = (
  m: Model,
  state: DeskState,
  row: NeedsRow
): { item: MenuItem | null; note: string } => {
  const none = { item: null, note: '' };
  const watched = m.watch.get(row.ticket);
  if (
    m.controls === null ||
    row.kind !== 'review' ||
    row.pr === null ||
    !watched ||
    String(watched.entry.pr) !== String(row.pr) ||
    watched.entry.state === 'merged' ||
    watched.entry.state === 'closed' ||
    copilotView(watched.entry) !== 'button'
  )
    return none;
  const { host, entry } = watched;
  const key = prCommandKey(row.ticket, entry.pr, 'copilot');
  const sent = m.prCommands.get(key);
  const press: Press = {
    kind: 'copilot',
    ticket: row.ticket,
    host,
    pr: entry.pr
  };
  if (state.controls.prSending.has(key) || sent?.state === 'pending')
    return { item: { label: 'Copilot…', press, disabled: true }, note: '' };
  if (awaitsWatch(sent, entry)) return none;
  const ui = {
    watch: m.watch,
    commands: m.prCommands,
    controls: state.controls
  };
  return {
    item: { label: 'Request Copilot review', press, disabled: false },
    note: whyNot(key, ui, sent)
  };
};

/** The second open item, named by what it opens; null where the PR or the primary button already opens it */
const secondItem = (
  row: NeedsRow,
  primary: RowButton,
  second: RowButton | null
): MenuItem | null => {
  if (!second) return null;
  const { press } = second;
  if (press.kind === 'url' && row.pr !== null && press.url === GH_PR + row.pr)
    return null;
  if (JSON.stringify(press) === JSON.stringify(primary.press)) return null;
  if (second.label !== 'Open') return second;
  if (press.kind === 'ticket') return { ...second, label: 'Open ticket' };
  if (primary.label === 'Open') return null;
  return {
    ...second,
    label:
      press.kind === 'url' && press.url.includes('linear.app')
        ? 'Open in Linear'
        : 'Open link'
  };
};

const EMPHASIS: readonly NeedsAction['kind'][] = ['merge', 'approve'];

/**
 * A row's primary button, the menu behind its ⋯ and a note on what a menu item was refused: the PR,
 * the ticket, a Copilot review, and Snooze last. A second Open that opens what
 * the primary or the PR item already does is left out
 */
export const rowButtons = (
  m: Model,
  state: DeskState,
  row: NeedsRow,
  now: number
): {
  primary: RowButton;
  emphasis: boolean;
  menu: MenuItem[];
  note: string;
} => {
  const primary = buttonOf(m, state, row, row.action, now);
  const second = row.secondary
    ? buttonOf(m, state, row, row.secondary, now)
    : null;
  const copilot = copilotItem(m, state, row);
  const snoozing = state.controls.snoozing.has(row.ticket);
  const menu: (MenuItem | null)[] = [
    row.pr === null
      ? null
      : {
          label: `Open PR #${row.pr}`,
          press: { kind: 'url', url: GH_PR + row.pr },
          disabled: false
        },
    secondItem(row, primary, second),
    copilot.item,
    row.snooze === null || m.controls === null
      ? null
      : {
          label: 'Snooze',
          press: { kind: 'snooze', ticket: row.ticket, snooze: row.snooze },
          disabled: snoozing,
          title: 'Until it changes',
          separated: true
        }
  ];
  const note = [state.controls.snoozeNotes.get(row.ticket) ?? '', copilot.note]
    .filter(Boolean)
    .join(' · ');
  return {
    primary,
    // The button that settles the row is drawn filled
    emphasis: EMPHASIS.includes(row.action.kind),
    menu: menu.filter((i): i is MenuItem => i !== null),
    note
  };
};
