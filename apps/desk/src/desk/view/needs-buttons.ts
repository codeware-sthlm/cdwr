import { prCommandKey } from '../commands';
import { CONFIRM_MS } from '../constants';
import type { Model } from '../model';
import type { DeskState } from '../state';

import { isTicketId } from './ids';
import type { NeedsAction, NeedsRow } from './overview';
import { awaitsWatch, labelState, mergeBlocker } from './waiting';

// What a Needs you row's two buttons say and do, from the same state the Waiting on you sheet's buttons read. Pure.

/** What a press does: send the PR's merge, label the ticket, open a URL in a new tab, or open the ticket's sheet */
export type Press =
  | { kind: 'merge'; ticket: string; host: string; pr: number }
  | { kind: 'label'; ticket: string }
  | { kind: 'url'; url: string }
  | { kind: 'ticket'; ticket: string };

export type RowButton = {
  label: string;
  press: Press;
  disabled: boolean;
  /** Why it is disabled, or what it will do */
  title?: string;
};

/** The ticket's sheet where the row is one ticket; its Linear page for a row that covers several */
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
  const watched = m.watch.get(row.ticket);
  if (
    m.controls === null ||
    !watched ||
    watched.entry.state === 'merged' ||
    watched.entry.state === 'closed'
  )
    return open;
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
    case 'accept':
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

/** A row's primary and secondary buttons; a primary that has become Open leaves no second Open beside it */
export const rowButtons = (
  m: Model,
  state: DeskState,
  row: NeedsRow,
  now: number
): { primary: RowButton; secondary: RowButton | null } => {
  const primary = buttonOf(m, state, row, row.action, now);
  const secondary = row.secondary
    ? buttonOf(m, state, row, row.secondary, now)
    : null;
  return {
    primary,
    secondary:
      secondary && primary.label === 'Open' && secondary.label === 'Open'
        ? null
        : secondary
  };
};
