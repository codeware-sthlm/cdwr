import {
  type CommandArgs,
  type DoneSection,
  type PrCommandState,
  type Resendable,
  doneCommandKey,
  doneCommandStates,
  dropCommandKey,
  dropCommandStates,
  isResendable,
  prCommandKey
} from '../commands';
import { CONFIRM_MS, GH_PR } from '../constants';
import type { Model } from '../model';
import type { DeskState } from '../state';
import type { QueueGap, WatchEntry } from '../types';

import { isTicketId } from './ids';
import { type Loop, handoffLines, stoppedGaps } from './loops';
import type { NeedsAction, NeedsRow } from './overview';
import type { DiscardWord } from './reel';
import type { SentryReason } from './sentry';
import {
  awaitsWatch,
  copilotView,
  labelState,
  mergeBlocker,
  watchedPr,
  whyNot
} from './waiting';

// What a Needs you row's button and menu say and do, from the wait rows. Pure.

/** What a press does: send the PR's merge, rerun or Copilot request, snooze, wake or label the ticket, snooze a Sentry card until it recurs, accept or decline an idea, dismiss a Sentry ticket, open a URL in a new tab, open the ticket's pane, start a chat thread with `text` waiting in the box, or open a chat thread, tick a hand-off line or drop an apply line */
export type Press =
  | { kind: 'merge'; ticket: string; host: string; pr: number }
  | { kind: 'copilot'; ticket: string; host: string; pr: number }
  | { kind: 'rerun'; ticket: string; host: string; pr: number }
  | {
      kind: 'snooze';
      ticket: string;
      snooze: { kind: string; eventAt: string | null };
    }
  | { kind: 'sentry-snooze'; ticket: string }
  | { kind: 'wake'; ticket: string }
  | { kind: 'gap-dismiss'; gap: string; note: string }
  | { kind: 'gap-restore'; gap: string }
  | { kind: 'label'; ticket: string }
  | { kind: 'idea-accept'; ticket: string }
  | { kind: 'idea-decline'; ticket: string; word: DiscardWord }
  | { kind: 'sentry-dismiss'; ticket: string; reason: SentryReason }
  | { kind: 'url'; url: string }
  | { kind: 'ticket'; ticket: string }
  | { kind: 'ask'; text: string }
  | { kind: 'chat-thread'; thread: string }
  | { kind: 'done'; ticket: string; item: string; section: DoneSection }
  | { kind: 'drop'; ticket: string; item: string; note: string }
  | { kind: 'apply-retry'; ticket: string; host: string }
  | {
      kind: 'resend';
      /** The refused row's id */
      id: number;
      host: string;
      command: Resendable;
      args: CommandArgs;
    }
  | { kind: 'command-dismiss'; id: number; host: string };

export type RowButton = {
  label: string;
  press: Press;
  disabled: boolean;
  /** Why it is disabled, or what it will do */
  title?: string;
  /** Why the last press failed to send or was refused, shown beside a phone card's button */
  note?: string;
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
  return mergeState(
    m,
    state,
    { kind: 'merge', ticket: row.ticket, host, pr: entry.pr },
    entry,
    now
  );
};

/** The Merge button's states, shared by a Needs you row and a phone card: sending, in the queue, blocked, confirming, ready */
const mergeState = (
  m: Model,
  state: DeskState,
  press: Extract<Press, { kind: 'merge' }>,
  entry: WatchEntry,
  now: number
): RowButton => {
  const key = prCommandKey(press.ticket, press.pr, 'merge');
  const sent = m.prCommands.get(key);
  if (state.controls.prSending.has(key) || sent?.state === 'pending')
    return { label: 'merging…', press, disabled: true };
  if (awaitsWatch(sent, entry))
    return { label: 'in the merge queue', press, disabled: true };
  const blocker = mergeBlocker(entry);
  if (blocker !== null)
    return { label: 'Merge', press, disabled: true, title: blocker };
  const asked = state.controls.mergeConfirm.get(press.ticket);
  return asked !== undefined && now - asked < CONFIRM_MS
    ? { label: 'Confirm merge', press, disabled: false }
    : { label: 'Merge', press, disabled: false };
};

/**
 * How long an applied rerun keeps the button off while the checks still read failed: the watch
 * can report again in the tick that applied it, before GitHub has queued the rerun. The host
 * refuses a rerun while the run is in progress, so this only covers that gap
 */
const RERUN_SETTLE_MS = 10 * 60_000;

/** The Rerun button of a phone card: sending, asked and waiting for the checks, or ready */
const rerunState = (
  m: Model,
  state: DeskState,
  press: Extract<Press, { kind: 'rerun' }>,
  entry: WatchEntry | undefined,
  now: number
): RowButton => {
  const key = prCommandKey(press.ticket, press.pr, 'rerun');
  const sent = m.prCommands.get(key);
  if (state.controls.prSending.has(key) || sent?.state === 'pending')
    return { label: 'rerunning…', press, disabled: true };
  const settling =
    sent?.state === 'applied' &&
    (sent.at === null || now - Date.parse(sent.at) < RERUN_SETTLE_MS) &&
    (entry?.ci === 'FAILURE' || entry?.ci === 'ERROR');
  if (
    sent?.state === 'applied' &&
    (!entry || awaitsWatch(sent, entry) || settling)
  )
    return {
      label: 'rerun asked',
      press,
      disabled: true,
      title: 'waiting for the checks'
    };
  return { label: 'Rerun', press, disabled: false };
};

/**
 * The button of a phone card's Rerun or Merge action, in the states of the Needs you row's Merge
 * button; disabled without desk controls. A ready button carries why the last press failed to
 * send or was refused as its `note`, which the phone shows beside it
 */
export const phonePrButton = (
  m: Model,
  state: DeskState,
  action: { kind: 'rerun' | 'merge'; ticket: string; host: string; pr: number },
  now: number
): RowButton => {
  const { ticket, host, pr } = action;
  const entry = m.watch.get(ticket)?.entry;
  const rerun = action.kind === 'rerun';
  const press: Press = rerun
    ? { kind: 'rerun', ticket, host, pr }
    : { kind: 'merge', ticket, host, pr };
  const off = (title: string): RowButton => ({
    label: rerun ? 'Rerun' : 'Merge',
    press,
    disabled: true,
    title
  });
  if (m.controls === null) return off('no desk controls');
  const b =
    press.kind === 'rerun'
      ? rerunState(m, state, press, entry, now)
      : entry
        ? mergeState(m, state, press, entry, now)
        : off('the watch holds no PR for this ticket');
  if (b.label !== 'Rerun' && b.label !== 'Merge') return b;
  const key = prCommandKey(ticket, pr, action.kind);
  const ui = {
    watch: m.watch,
    commands: m.prCommands,
    controls: state.controls
  };
  const note = whyNot(key, ui, m.prCommands.get(key));
  return note ? { ...b, note } : b;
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
    case 'rerun': {
      // The watch's live hold of the PR the Rerun sends to; without one a question is answered in
      // Linear, and anything else offers its second way
      const watched = watchedPr(m, row);
      if (!watched)
        return row.kind === 'question' && row.secondary
          ? link('Answer', row.secondary.target)
          : row.secondary
            ? buttonOf(m, state, row, row.secondary, now)
            : {
                label: 'Open',
                press: openPress(row, action.target),
                disabled: false
              };
      return phonePrButton(
        m,
        state,
        {
          kind: 'rerun',
          ticket: row.ticket,
          host: watched.host,
          pr: watched.entry.pr
        },
        now
      );
    }
    case 'approve':
    case 'approve-pr':
    case 'answer':
      return link(action.label, action.target);
    // A loop's recovery actions: no Needs you row offers them
    case 'apply-retry':
    case 'resend':
    case 'command-dismiss':
      return {
        label: 'Open',
        press: openPress(row, row.action.target),
        disabled: false
      };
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

const EMPHASIS: readonly NeedsAction['kind'][] = [
  'merge',
  'approve',
  'approve-pr',
  'rerun'
];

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
    // The PR item is left out where the primary button already opens it
    row.pr === null ||
    (primary.press.kind === 'url' && primary.press.url === GH_PR + row.pr)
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

/** The longest line the desk-command function takes as an item */
export const ITEM_MAX = 500;

/** What the Done and Drop buttons of every loop row read, built once per render */
type HandoffCtx = {
  stopped: readonly QueueGap[];
  /** The Drop commands by `dropCommandKey` */
  drops: ReadonlyMap<string, PrCommandState>;
  /** The Done commands by `doneCommandKey` */
  ticks: ReadonlyMap<string, PrCommandState>;
};

const handoffCtx = (m: Model, state: DeskState, now: number): HandoffCtx => {
  const rows = state.data.deskCommands ?? [];
  return {
    stopped: stoppedGaps(m),
    drops: dropCommandStates(rows, now),
    ticks: doneCommandStates(rows, now)
  };
};

/** The Done or Drop button of a hand-off loop's one open line, in the states of the hand-off line's own `DropControl`; null without desk controls or for a line it does not offer */
const handoffButton = (
  m: Model,
  state: DeskState,
  ticket: string,
  ctx: HandoffCtx
): RowButton | null => {
  if (m.controls === null || state.controls.target === null) return null;
  const lines = handoffLines(m, ticket, ctx.stopped);
  const only = lines.length === 1 ? lines[0] : null;
  if (!only) return null;
  const c = state.controls;
  const item = only.kind === 'apply' ? only.item.text : only.text;
  if (!item || item.length > ITEM_MAX) return null;
  const dropKey = dropCommandKey(ticket, item);
  const doneKey = doneCommandKey(ticket, item, 'handoff');
  const dropSent = ctx.drops.get(dropKey);
  const doneSent = ctx.ticks.get(doneKey);
  const dropBusy = c.dropSending.has(dropKey) || dropSent?.state === 'pending';
  const doneBusy = c.doneSending.has(doneKey) || doneSent?.state === 'pending';
  // An apply item only drops once the scheduler has written an outcome for it
  if (only.kind === 'apply') {
    if (!only.item.outcome) return null;
    const press: Press = { kind: 'drop', ticket, item, note: '' };
    if (dropBusy) return { label: 'Dropping…', press, disabled: true };
    if (dropSent?.state === 'applied')
      return { label: 'dropped', press, disabled: true };
    const note =
      c.dropNotes.get(dropKey) ??
      (dropSent?.state === 'refused' ? dropSent.note : '');
    return {
      label: 'Drop',
      press,
      disabled: doneBusy,
      ...(note ? { note } : {})
    };
  }
  const press: Press = { kind: 'done', ticket, item, section: 'handoff' };
  if (dropSent?.state === 'applied')
    return { label: 'dropped', press, disabled: true };
  if (doneBusy) return { label: 'Ticking…', press, disabled: true };
  if (doneSent?.state === 'applied')
    return { label: 'done', press, disabled: true };
  const note =
    c.doneNotes.get(doneKey) ??
    (doneSent?.state === 'refused' ? doneSent.note : '');
  return {
    label: 'Done',
    press,
    disabled: dropBusy,
    ...(note ? { note } : {})
  };
};

/** The key a Retry apply, Resend or Dismiss is kept under in the controls' sending set and notes */
export const recoverKey = (
  kind: 'retry' | 'resend' | 'dismiss',
  target: string | number
): string => `${kind} ${target}`;

type Refused = Extract<PrCommandState, { state: 'refused' }>;

/** The refused row a command-refused loop stands for; its id is the loop action's target */
const refusedOfLoop = (m: Model, loop: Loop): Refused | null => {
  const target = loop.action?.target;
  if (target === undefined) return null;
  for (const s of [...m.prCommands.values(), ...m.platformCommands.values()])
    if (s.state === 'refused' && String(s.id) === target) return s;
  return null;
};

/** A recovery button: sending or a pending command disables it; a refusal of the last one shows as its note */
const recoverButton = (
  state: DeskState,
  key: string,
  label: string,
  busy: string,
  press: Press,
  sent?: PrCommandState
): RowButton => {
  const c = state.controls;
  if (c.recoverSending.has(key) || sent?.state === 'pending')
    return { label: busy, press, disabled: true };
  const note =
    c.recoverNotes.get(key) ?? (sent?.state === 'refused' ? sent.note : '');
  return { label, press, disabled: false, ...(note ? { note } : {}) };
};

/**
 * The buttons of the loops that recover a stopped command: Retry apply on an apply-stopped loop; Resend
 * (where sending the refused command again is safe) with Dismiss as its second, or Dismiss alone, on a
 * command-refused loop. None without desk controls
 */
const recoverButtons = (
  m: Model,
  state: DeskState,
  loop: Loop
): { primary: RowButton | null; secondary: RowButton | null } => {
  const none = { primary: null, secondary: null };
  if (m.controls === null || state.controls.target === null) return none;
  if (loop.kind === 'apply-stopped' && loop.ticket !== null) {
    const ticket = loop.ticket;
    // The scheduler refuses to retry an invalid list or one retried 3 times: the gap says so
    const gap = m.gaps.find(
      (g) => g.kind === 'apply-stopped' && g.ticket === ticket
    );
    if (gap?.retry === false) return none;
    // The host that watches the ticket's PR runs its apply list
    const host = m.watch.get(ticket)?.host ?? m.controls.host;
    return {
      primary: recoverButton(
        state,
        recoverKey('retry', ticket),
        'Retry apply',
        'Retrying…',
        { kind: 'apply-retry', ticket, host },
        m.applyRetries.get(ticket)
      ),
      secondary: null
    };
  }
  if (loop.kind !== 'command-refused') return none;
  const refused = refusedOfLoop(m, loop);
  if (refused === null) return none;
  const dismiss = recoverButton(
    state,
    recoverKey('dismiss', refused.id),
    'Dismiss',
    'Dismissing…',
    { kind: 'command-dismiss', id: refused.id, host: refused.host }
  );
  if (!isResendable(refused.kind)) return { primary: dismiss, secondary: null };
  return {
    primary: recoverButton(
      state,
      recoverKey('resend', refused.id),
      'Resend',
      'Resending…',
      {
        kind: 'resend',
        id: refused.id,
        host: refused.host,
        command: refused.kind,
        args: refused.args
      }
    ),
    secondary: dismiss
  };
};

/** The actions of a loop whose primary button is the Needs you row's own */
const ROW_ACTIONS: readonly NeedsAction['kind'][] = [
  'merge',
  'rerun',
  'approve',
  'approve-pr',
  'answer'
];

/** The actions that move their loop: its button is drawn filled, any other outlined. Label is filled on the Loops tab; the Overview card opens the ticket for it */
const MOVING: readonly NeedsAction['kind'][] = [
  ...ROW_ACTIONS,
  'label',
  'apply-retry',
  'resend'
];

/** Whether a loop's button is drawn filled: its action moves the loop and the button can be pressed */
export const loopEmphasis = (loop: Loop, button: RowButton): boolean =>
  loop.action !== null && MOVING.includes(loop.action.kind) && !button.disabled;

/**
 * The one button of each loop's row, found by a function built once for a render. A hand-off loop
 * with a single open line gets Done (a hand-off item) or Drop (an apply item); a loop whose action
 * is a merge, rerun, approve or answer gets the primary button of its Needs you row, found among
 * `rows` by ticket and action, so merging…, Confirm merge and a refusal carry over. Null for every
 * other loop: its row opens the ticket
 */
export const loopButtonsOf = (
  m: Model,
  state: DeskState,
  rows: readonly NeedsRow[],
  now: number
): ((loop: Loop) => RowButton | null) => {
  const ctx = handoffCtx(m, state, now);
  return (loop) => {
    if (loop.kind === 'apply-stopped' || loop.kind === 'command-refused')
      return recoverButtons(m, state, loop).primary;
    if (loop.ticket === null) return null;
    if (loop.kind === 'handoff') {
      const button = handoffButton(m, state, loop.ticket, ctx);
      if (button) return button;
    }
    const { action } = loop;
    if (action === null || !ROW_ACTIONS.includes(action.kind)) return null;
    const row = loopRowOf(rows, loop);
    return row ? rowButtons(m, state, row, now).primary : null;
  };
};

/** The quiet second button of a loop: Dismiss beside the Resend of a refused command; null for every other loop */
export const loopSecondaryOf =
  (m: Model, state: DeskState): ((loop: Loop) => RowButton | null) =>
  (loop) =>
    recoverButtons(m, state, loop).secondary;

/** The Needs you row a loop came from, found by ticket and action; null for a ticketless loop or one no row offers */
export const loopRowOf = (
  rows: readonly NeedsRow[],
  loop: Loop
): NeedsRow | null => {
  const { action } = loop;
  if (loop.ticket === null || action === null) return null;
  return (
    rows.find(
      (r) =>
        r.ticket === loop.ticket &&
        r.action.kind === action.kind &&
        r.action.label === action.label &&
        r.action.target === action.target
    ) ?? null
  );
};

/** The button of one loop's row; see `loopButtonsOf` */
export const loopButton = (
  m: Model,
  state: DeskState,
  loop: Loop,
  rows: readonly NeedsRow[],
  now: number
): RowButton | null => loopButtonsOf(m, state, rows, now)(loop);
