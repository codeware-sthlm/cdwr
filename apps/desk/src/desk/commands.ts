// Sends desk commands to the desk-command Edge Function with the device token as the bearer

import type { NotifyDial, NotifyLevel } from './types';
import { liveMute } from './view/controls';

export type CommandKind =
  | 'pause'
  | 'resume'
  | 'run'
  | 'limit'
  | 'abandon'
  | 'snooze'
  | 'wake'
  | 'copilot'
  | 'merge'
  | 'rerun'
  | 'review'
  | 'dismiss'
  | 'gap-dismiss'
  | 'gap-restore'
  | 'drop'
  | 'done'
  | 'restart'
  | 'rollback'
  | 'gate'
  | 'triage'
  | 'idea-accept'
  | 'idea-decline'
  | 'sentry-dismiss'
  | 'notify'
  | 'guard'
  | 'guard-decline'
  | 'refine-accept'
  | 'ready'
  | 'later'
  | 'later-clear'
  | 'pile'
  | 'dismiss-batch'
  | 'seen'
  | 'chat-file'
  | 'chat-edit'
  | 'apply-retry'
  | 'command-dismiss'
  | 'plan-hold';

/**
 * The kinds a refused command's Resend may send again: the scheduler re-checks each one when it applies it, so
 * a second send is safe. `restart` and `rollback` act on production each time they apply, and `gate` opens or
 * closes a production site past the Sites page's confirm step, so a refused one gets Dismiss only
 */
export const RESENDABLE = ['copilot', 'rerun', 'merge'] as const;

/** Whether a refused row's kind may be resent */
export const isResendable = (kind: string): kind is Resendable =>
  (RESENDABLE as readonly string[]).includes(kind);

export type Resendable = (typeof RESENDABLE)[number];

/** The kinds a PR's buttons send; they belong to a ticket's review row, like snooze and wake */
export type PrCommandKind = 'copilot' | 'merge' | 'rerun';

/** The kinds a tenant's sheet sends; they belong to a tenant's app or site */
export type PlatformCommandKind = 'restart' | 'rollback' | 'gate';

/** The kinds behind a control; snooze, wake, copilot, merge, rerun, dismiss, gap-dismiss, gap-restore, drop, done, triage, idea-accept, idea-decline, sentry-dismiss and refine-accept belong to a ticket, finding, gap or Sentry issue, review to the Review panel, restart, rollback and gate to a tenant, and guard and guard-decline to the Guard page, seen moves the Activity mark, and chat-file and chat-edit file a chat thread's draft and apply its ticket edit, so they stay in no control's state */
export type ControlKind = Exclude<
  CommandKind,
  | 'seen'
  | 'chat-file'
  | 'chat-edit'
  | 'guard'
  | 'guard-decline'
  | 'snooze'
  | 'wake'
  | 'copilot'
  | 'merge'
  | 'rerun'
  | 'review'
  | 'dismiss'
  | 'gap-dismiss'
  | 'gap-restore'
  | 'drop'
  | 'done'
  | 'triage'
  | 'idea-accept'
  | 'idea-decline'
  | 'sentry-dismiss'
  | 'refine-accept'
  | 'ready'
  | 'later'
  | 'later-clear'
  | 'pile'
  | 'dismiss-batch'
  | 'restart'
  | 'rollback'
  | 'gate'
  | 'apply-retry'
  | 'command-dismiss'
>;

export type CommandStatus = 'pending' | 'applied' | 'refused';

/**
 * `value` for limit; `background` and `work` (whole percents) for plan-hold; `thread` (its id) with `event` (the ticket-draft's id) for chat-file, and `thread` with `event` (the ticket-edit's id) for chat-edit; `session` for abandon, the session the desk showed; `ticket` for
 * snooze, wake, copilot, merge and rerun, and `kind` (a waiting row's kind) with `eventAt` (ISO, or
 * null) for snooze; `pr` (the number) for copilot, merge and rerun; `finding` (its id) with an
 * optional `note` for dismiss; `gap` (its id, `COD-n:kind`) with an optional `note` for gap-dismiss, and `gap` alone for gap-restore; `ticket` with `item` (an open hand-off or Apply list line's text after its box)
 * and `note` (a reason, or null) for drop, `ticket` with `item` (an open hand-off or before-merge line's text) and `section` (`handoff` or `before`) for done; `tenant` (its slug) for restart, rollback and gate, with `app` (the Fly
 * app) and `sha` (the commit its machines run, or null) for restart and rollback and `action` for gate;
 * `level` with `muteUntil` (a future UTC ISO time, or null to clear the mute) for notify;
 * `op` for guard: `hold-add` with `glob` and `reason`, `hold-remove` with `glob`, `area` with `area` and its `level`;
 * `id` (the suggestion's) for guard-decline; `key` (`activity`) with `at` (a UTC ISO time) for seen;
 * `finding` (the proposal's id) for refine-accept;
 * `shortId` (the Sentry issue's) for triage; `ticket` for idea-accept, and `ticket` with `word` (a discard word) for idea-decline; `ticket` with `reason` (a Sentry reason) for sentry-dismiss, and `eventAt` for a snooze of kind `sentry` is the press time;
 * `ticket` for ready and later-clear; `ticket` with `until` (a `YYYY-MM-DD` day, or null for until it changes) and `updatedAt` (the ticket's, ISO) for later;
 * `op` (`add` with `ticket` and `reason`, or `remove` with `ticket`) for pile; `items` (1 to 25 tickets, each with its reason) for dismiss-batch;
 * `ticket` for apply-retry; `command` (a refused `desk_commands` row's id) for command-dismiss
 */
export type CommandArgs = {
  finding?: string;
  gap?: string;
  note?: string | null;
  item?: string;
  section?: DoneSection;
  value?: number;
  background?: number;
  work?: number;
  session?: string;
  ticket?: string;
  kind?: string;
  eventAt?: string | null;
  pr?: number;
  tenant?: string;
  app?: string;
  sha?: string | null;
  action?: 'open' | 'close';
  level?: NotifyLevel | 'self-merge' | 'hold';
  muteUntil?: string | null;
  op?: 'hold-add' | 'hold-remove' | 'area' | 'add' | 'remove';
  until?: string | null;
  updatedAt?: string;
  items?: { ticket: string; reason: string }[];
  glob?: string;
  reason?: string;
  area?: string;
  id?: number;
  thread?: string;
  event?: number;
  key?: string;
  at?: string;
  shortId?: string;
  word?: string;
  command?: number;
};

/** The function's answer to a stored command */
export type CommandReply = {
  id: number;
  status: CommandStatus;
  note: string | null;
};

export type CommandErrorCode =
  'unauthorized' | 'network' | 'bad_request' | 'not_live' | 'server';

export class CommandError extends Error {
  readonly code: CommandErrorCode;

  constructor(code: CommandErrorCode, message: string) {
    super(message);
    this.name = 'CommandError';
    this.code = code;
  }
}

export type CommandTarget = {
  supabaseUrl: string;
  controlToken: string;
  fetch?: typeof fetch;
};

const endpoint = (supabaseUrl: string): string =>
  `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/desk-command`;

const post = async (
  { supabaseUrl, controlToken, fetch: send = fetch }: CommandTarget,
  body: string
): Promise<Response> => {
  try {
    return await send(endpoint(supabaseUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${controlToken}`,
        'Content-Type': 'application/json'
      },
      body
    });
  } catch (error) {
    throw new CommandError(
      'network',
      error instanceof Error ? error.message : String(error)
    );
  }
};

const errorText = async (res: Response): Promise<string> => {
  try {
    const body: unknown = await res.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
    )
      return body.error;
  } catch {
    // Not JSON; the status says enough
  }
  return `HTTP ${res.status}`;
};

/**
 * Checks the token without storing a command: the function reads the token before the
 * body, so a body that is not JSON answers 400 for a good token and 401 for a bad one.
 */
export const checkToken = async (target: CommandTarget): Promise<void> => {
  const res = await post(target, 'token check');
  if (res.status === 400) return;
  if (res.status === 401)
    throw new CommandError(
      'unauthorized',
      'The desk-command function rejected this token.'
    );
  throw new CommandError('server', await errorText(res));
};

const isStatus = (value: unknown): value is CommandStatus =>
  value === 'pending' || value === 'applied' || value === 'refused';

/** The desk-command function's `error` for a kind outside its list */
const UNKNOWN_KIND = 'Bad kind';

/** Sends one command; the reply says whether it waits for the scheduler, was applied or refused */
export const sendCommand = async (
  target: CommandTarget,
  host: string,
  kind: CommandKind,
  args: CommandArgs = {}
): Promise<CommandReply> => {
  const res = await post(target, JSON.stringify({ host, kind, args }));
  if (res.status === 401)
    throw new CommandError('unauthorized', 'The control token was rejected.');
  if (res.status === 400) {
    const error = await errorText(res);
    // The function answers 400 `Bad kind` for a kind it does not know yet: the button ships before the deploy
    if (error === UNKNOWN_KIND)
      throw new CommandError(
        'not_live',
        "Not live yet: the desk-command function doesn't know this button. It deploys after the merge, so try again in a few minutes; if it lasts, its deploy is missing."
      );
    throw new CommandError('bad_request', error);
  }
  if (!res.ok) throw new CommandError('server', await errorText(res));
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new CommandError('server', 'The reply was not JSON.');
  }
  if (
    typeof body !== 'object' ||
    body === null ||
    !('id' in body) ||
    typeof body.id !== 'number' ||
    !('status' in body) ||
    !isStatus(body.status)
  )
    throw new CommandError('server', 'The reply did not name the command.');
  const note =
    'note' in body && typeof body.note === 'string' ? body.note : null;
  return { id: body.id, status: body.status, note };
};

/** The controls the desk shows; pause and resume share one */
export type Control =
  'pause' | 'run' | 'limit' | 'abandon' | 'notify' | 'plan-hold';

const CONTROL: Record<ControlKind, Control> = {
  pause: 'pause',
  resume: 'pause',
  run: 'run',
  limit: 'limit',
  abandon: 'abandon',
  notify: 'notify',
  'plan-hold': 'plan-hold'
};

/** The fields of a `desk_commands` row the state reads */
export type CommandRowLike = {
  id: number;
  at: string;
  args: unknown;
  host: string;
  kind: string;
  status: string;
  applied_at: string | null;
  note: string | null;
};

export type ControlState =
  | { state: 'idle' }
  | { state: 'pending'; kind: ControlKind }
  | { state: 'refused'; kind: ControlKind; note: string };

/** What the host's newest `queue_state` row reports, to tell an applied command took effect */
export type Reported = {
  /** When the row was published, ISO; null without one */
  at: string | null;
  paused: boolean;
  limit: number | null;
  /** The host's notification dial; undefined when it reports none */
  notify: NotifyDial | undefined;
  /** The thresholds the gate reads; null while it reads none and runs on the defaults */
  planHold: { background: number; work: number } | null;
};

const valueOf = (args: unknown): number | null =>
  typeof args === 'object' &&
  args !== null &&
  'value' in args &&
  typeof args.value === 'number'
    ? args.value
    : null;

/** Whether the gate reads the thresholds a plan-hold asked for */
const planHoldTookEffect = (
  args: unknown,
  read: Reported['planHold']
): boolean =>
  typeof args === 'object' &&
  args !== null &&
  read !== null &&
  'background' in args &&
  'work' in args &&
  args.background === read.background &&
  args.work === read.work;

/** Whether the host's dial shows the level and mute a notify asked for; a mute that has passed reads as none */
const notifyTookEffect = (
  args: unknown,
  dial: NotifyDial | undefined,
  now: number
): boolean => {
  if (typeof args !== 'object' || args === null || !dial) return false;
  const asked = 'muteUntil' in args ? liveMute(args.muteUntil, now) : null;
  return (
    'level' in args &&
    args.level === dial.level &&
    asked === liveMute(dial.muteUntil, now)
  );
};

/** Whether the host reports what an applied command asked for; a paused tick republishes an old queue view, so the time alone is not enough */
const tookEffect = (
  kind: ControlKind,
  args: unknown,
  appliedAt: string | null,
  reported: Reported,
  now: number
): boolean => {
  if (kind === 'abandon') return true;
  if (appliedAt === null || reported.at === null) return false;
  if (Date.parse(reported.at) < Date.parse(appliedAt)) return false;
  switch (kind) {
    case 'pause':
      return reported.paused;
    case 'resume':
      return !reported.paused;
    case 'run':
      return true;
    case 'limit':
      return reported.limit === valueOf(args);
    case 'notify':
      return notifyTookEffect(args, reported.notify, now);
    case 'plan-hold':
      return planHoldTookEffect(args, reported.planHold);
  }
};

/** The thresholds the host's newest plan-hold row asked for; null without a valid one */
export const askedPlanHold = (
  rows: readonly CommandRowLike[],
  host: string
): { background: number; work: number } | null => {
  let newest: CommandRowLike | null = null;
  for (const row of rows)
    if (
      row.host === host &&
      row.kind === 'plan-hold' &&
      (!newest || row.id > newest.id)
    )
      newest = row;
  const args = newest?.args;
  return typeof args === 'object' &&
    args !== null &&
    'background' in args &&
    'work' in args &&
    typeof args.background === 'number' &&
    typeof args.work === 'number'
    ? { background: args.background, work: args.work }
    : null;
};

/** A pending row older than this is one the scheduler expires (its DESK_STALE_SECS) */
export const PENDING_MAX_MS = 2 * 60 * 60 * 1000;

/** How long a refusal note stays beside its control */
export const REFUSED_SHOW_MS = 15 * 60 * 1000;

const isKind = (value: string): value is ControlKind =>
  Object.hasOwn(CONTROL, value);

/**
 * Each control's state on one host from its newest command row. An applied row stays
 * pending until the host reports its effect (`tookEffect`); abandon is applied in place, so
 * it is done once applied. A refusal shows for REFUSED_SHOW_MS, a pending row for
 * PENDING_MAX_MS.
 */
export const controlStates = (
  rows: readonly CommandRowLike[],
  host: string,
  reported: Reported,
  now: number
): Record<Control, ControlState> => {
  const states: Record<Control, ControlState> = {
    pause: { state: 'idle' },
    run: { state: 'idle' },
    limit: { state: 'idle' },
    abandon: { state: 'idle' },
    notify: { state: 'idle' },
    'plan-hold': { state: 'idle' }
  };
  const newest = new Map<Control, { row: CommandRowLike; kind: ControlKind }>();
  for (const row of rows) {
    if (row.host !== host || !isKind(row.kind)) continue;
    const control = CONTROL[row.kind];
    const seen = newest.get(control);
    if (!seen || row.id > seen.row.id)
      newest.set(control, { row, kind: row.kind });
  }
  for (const [control, { row, kind }] of newest) {
    const age = now - Date.parse(row.applied_at ?? row.at);
    if (row.status === 'pending') {
      if (age <= PENDING_MAX_MS) states[control] = { state: 'pending', kind };
    } else if (row.status === 'refused') {
      if (age <= REFUSED_SHOW_MS)
        states[control] = {
          state: 'refused',
          kind,
          note: row.note ?? 'refused'
        };
    } else if (
      row.status === 'applied' &&
      !tookEffect(kind, row.args, row.applied_at, reported, now) &&
      age <= PENDING_MAX_MS
    )
      states[control] = { state: 'pending', kind };
  }
  return states;
};

/** A refused row's own `id`, `host`, `kind` and `args`: what Resend posts again and Dismiss names */
export type RefusedRow = {
  id: number;
  host: string;
  kind: string;
  args: CommandArgs;
};

/** Where a ticket's Copilot, Merge or Rerun command stands; `at` is when the scheduler applied it, ISO. A refused one carries its row, for Resend and Dismiss */
export type PrCommandState =
  | { state: 'pending' }
  | ({ state: 'refused'; note: string } & RefusedRow)
  | { state: 'applied'; at: string | null };

const refusedOf = (row: CommandRowLike): RefusedRow => ({
  id: row.id,
  host: row.host,
  kind: row.kind,
  args:
    typeof row.args === 'object' &&
    row.args !== null &&
    !Array.isArray(row.args)
      ? (row.args as CommandArgs)
      : {}
});

/** The ids of the refused rows a person dismissed, from the applied `command-dismiss` rows; the desk hides each */
export const dismissedCommandIds = (
  rows: readonly CommandRowLike[]
): Set<number> => {
  const ids = new Set<number>();
  for (const row of rows) {
    if (row.kind !== 'command-dismiss' || row.status !== 'applied') continue;
    const target =
      typeof row.args === 'object' &&
      row.args !== null &&
      'command' in row.args &&
      typeof row.args.command === 'number'
        ? row.args.command
        : null;
    if (target !== null) ids.add(target);
  }
  return ids;
};

const isPrKind = (value: string): value is PrCommandKind =>
  value === 'copilot' || value === 'merge' || value === 'rerun';

const ticketOf = (args: unknown): string | null =>
  typeof args === 'object' &&
  args !== null &&
  'ticket' in args &&
  typeof args.ticket === 'string'
    ? args.ticket
    : null;

const prOf = (args: unknown): number | null => {
  if (typeof args !== 'object' || args === null || !('pr' in args)) return null;
  const pr = Number(args.pr);
  return Number.isInteger(pr) ? pr : null;
};

/** The key a ticket's command for a PR is kept under in `prCommandStates` */
export const prCommandKey = (
  ticket: string,
  pr: number | string,
  kind: PrCommandKind
): string => `${ticket} ${Number(pr)} ${kind}`;

/**
 * Each ticket PR's Copilot, Merge and Rerun command from its newest row, keyed by `prCommandKey`. A pending
 * row shows for PENDING_MAX_MS, a refusal or an applied row for REFUSED_SHOW_MS; older ones are
 * absent, and the watch says what became of the PR.
 */
export const prCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    const ticket = ticketOf(row.args);
    const pr = prOf(row.args);
    if (ticket === null || pr === null || !isPrKind(row.kind)) continue;
    const key = prCommandKey(ticket, pr, row.kind);
    const seen = newest.get(key);
    if (!seen || row.id > seen.id) newest.set(key, row);
  }
  return settled(newest, now);
};

/** Each key's newest row as its command state, within the windows of `prCommandStates` */
const settled = (
  newest: ReadonlyMap<string, CommandRowLike>,
  now: number
): Map<string, PrCommandState> => {
  const states = new Map<string, PrCommandState>();
  for (const [key, row] of newest) {
    const age = now - Date.parse(row.applied_at ?? row.at);
    if (row.status === 'pending') {
      if (age <= PENDING_MAX_MS) states.set(key, { state: 'pending' });
    } else if (row.status === 'refused') {
      if (age <= REFUSED_SHOW_MS)
        states.set(key, {
          state: 'refused',
          note: row.note ?? 'refused',
          ...refusedOf(row)
        });
    } else if (row.status === 'applied' && age <= REFUSED_SHOW_MS)
      states.set(key, { state: 'applied', at: row.applied_at });
  }
  return states;
};

/** The key a ticket's Drop command for one line is kept under in `dropCommandStates` */
export const dropCommandKey = (ticket: string, item: string): string =>
  `${ticket} ${item}`;

/** The block a Done ticks a line in: the hand-off checklist, or the steps due before the merge */
export type DoneSection = 'handoff' | 'before';

/** The key a ticket's Done command for one line of a block is kept under in `doneCommandStates` */
export const doneCommandKey = (
  ticket: string,
  item: string,
  section: DoneSection
): string => `done ${section} ${ticket} ${item}`;

/** The newest `kind` command of each line, keyed by `key` (null skips a row), within the windows of `prCommandStates` */
const itemCommandStates = (
  rows: readonly CommandRowLike[],
  now: number,
  kind: 'drop' | 'done',
  key: (ticket: string, item: string, args: unknown) => string | null
): Map<string, PrCommandState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    if (row.kind !== kind) continue;
    const ticket = ticketOf(row.args);
    const item = stringArg(row.args, 'item');
    if (ticket === null || item === null) continue;
    const k = key(ticket, item, row.args);
    if (k === null) continue;
    const seen = newest.get(k);
    if (!seen || row.id > seen.id) newest.set(k, row);
  }
  return settled(newest, now);
};

/**
 * Each hand-off or Apply list line's Drop command from its newest row, keyed by `dropCommandKey`;
 * the windows are `prCommandStates`'s.
 */
export const dropCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> =>
  itemCommandStates(rows, now, 'drop', dropCommandKey);

/** Each hand-off or before-merge line's Done command from its newest row, keyed by `doneCommandKey`; the windows are `prCommandStates`'s */
export const doneCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> =>
  itemCommandStates(rows, now, 'done', (ticket, item, args) => {
    const section = stringArg(args, 'section');
    return section === 'handoff' || section === 'before'
      ? doneCommandKey(ticket, item, section)
      : null;
  });

/** The Triage commands from each Sentry short id's newest row, keyed by short id; the windows are `prCommandStates`'s */
export const triageCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    if (row.kind !== 'triage') continue;
    const shortId = stringArg(row.args, 'shortId');
    if (shortId === null) continue;
    const seen = newest.get(shortId);
    if (!seen || row.id > seen.id) newest.set(shortId, row);
  }
  return settled(newest, now);
};

/** The newest command of the given kinds per ticket, as its state within the windows of `prCommandStates` */
const ticketCommandStates = (
  rows: readonly CommandRowLike[],
  now: number,
  kinds: readonly string[]
): Map<string, PrCommandState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    if (!kinds.includes(row.kind)) continue;
    const ticket = ticketOf(row.args);
    if (ticket === null) continue;
    const seen = newest.get(ticket);
    if (!seen || row.id > seen.id) newest.set(ticket, row);
  }
  return settled(newest, now);
};

/** The Yes and No commands on an idea ticket from its newest row of either kind, keyed by ticket; the windows are `prCommandStates`'s */
export const ideaCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> =>
  ticketCommandStates(rows, now, ['idea-accept', 'idea-decline']);

/** The Dismiss commands on a Sentry ticket from its newest row, keyed by ticket; the windows are `prCommandStates`'s */
export const sentryDismissStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> =>
  ticketCommandStates(rows, now, ['sentry-dismiss']);

/** The Retry apply commands on a ticket's stopped apply list from its newest row, keyed by ticket; the windows are `prCommandStates`'s */
export const applyRetryStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> =>
  ticketCommandStates(rows, now, ['apply-retry']);

/** The Ready commands on a Not ready card from its newest row, keyed by ticket; the windows are `prCommandStates`'s */
export const readyCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PrCommandState> => ticketCommandStates(rows, now, ['ready']);

/** A Dismiss batch: an applied one carries the scheduler's note, which names the tickets it refused */
export type BatchState =
  | Exclude<PrCommandState, { state: 'applied' }>
  | { state: 'applied'; at: string | null; note: string | null };

/** The newest Dismiss batch, the one the Dismiss pile page shows; null when none is within its window */
export const dismissBatchState = (
  rows: readonly CommandRowLike[],
  now: number
): BatchState | null => {
  let newest: CommandRowLike | null = null;
  for (const row of rows)
    if (row.kind === 'dismiss-batch' && (newest === null || row.id > newest.id))
      newest = row;
  if (newest === null) return null;
  const state = settled(new Map([['batch', newest]]), now).get('batch');
  if (!state) return null;
  return state.state === 'applied'
    ? { state: 'applied', at: state.at, note: newest.note }
    : state;
};

const eventOf = (args: unknown): number | null =>
  typeof args === 'object' &&
  args !== null &&
  'event' in args &&
  typeof args.event === 'number'
    ? args.event
    : null;

/** The key a ticket draft's File command is kept under in `chatFileCommandStates`: the draft's event id */
export const chatFileKey = (event: number): string => String(event);

/** A draft's File command: the command states, or `expired` for a row past its window, which still says a row exists */
export type ChatFileState = PrCommandState | { state: 'expired' };

/**
 * The File commands of a chat's ticket drafts, and the Apply commands of its ticket edits (event ids
 * never repeat across kinds), from each event's newest row, keyed by `chatFileKey`.
 * A pending row shows for PENDING_MAX_MS and a refusal for REFUSED_SHOW_MS, then read `expired`; an
 * applied one for as long as the rows read hold it, and the desk reads those whatever their age,
 * since a draft is filed once and the button must not return.
 */
export const chatFileCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, ChatFileState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    if (row.kind !== 'chat-file' && row.kind !== 'chat-edit') continue;
    const event = eventOf(row.args);
    if (event === null) continue;
    const key = chatFileKey(event);
    const seen = newest.get(key);
    // An applied row is terminal: a later refused duplicate must not hide it
    if (seen?.status === 'applied' && row.status !== 'applied') continue;
    if (
      !seen ||
      row.id > seen.id ||
      (row.status === 'applied' && seen.status !== 'applied')
    )
      newest.set(key, row);
  }
  const states = new Map<string, ChatFileState>();
  for (const [key, row] of newest) {
    const age = now - Date.parse(row.applied_at ?? row.at);
    if (row.status === 'pending')
      states.set(
        key,
        age <= PENDING_MAX_MS ? { state: 'pending' } : { state: 'expired' }
      );
    else if (row.status === 'refused')
      states.set(
        key,
        age <= REFUSED_SHOW_MS
          ? {
              state: 'refused',
              note: row.note ?? 'refused',
              ...refusedOf(row)
            }
          : { state: 'expired' }
      );
    else if (row.status === 'applied')
      states.set(key, { state: 'applied', at: row.applied_at });
  }
  return states;
};

/** Where a tenant's restart, rollback or gate command stands; a gate carries the `action` of its newest row */
export type PlatformCommandState = PrCommandState & {
  action?: 'open' | 'close';
  /** When a pending command was asked for, in ms */
  since?: number;
};

const isPlatformKind = (value: string): value is PlatformCommandKind =>
  value === 'restart' || value === 'rollback' || value === 'gate';

const stringArg = (args: unknown, name: string): string | null => {
  if (typeof args !== 'object' || args === null || !(name in args)) return null;
  const value = (args as Record<string, unknown>)[name];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** The key a tenant's command is kept under in `platformCommandStates`: `restart <app>`, `rollback <app>`, `gate <tenant>` */
export const platformCommandKey = (
  kind: PlatformCommandKind,
  target: string
): string => `${kind} ${target}`;

/**
 * Each app's restart and rollback and each tenant's gate command from its newest row, keyed by
 * `platformCommandKey`; the windows are `prCommandStates`'s. A gate state carries the `action` of
 * its row.
 */
export const platformCommandStates = (
  rows: readonly CommandRowLike[],
  now: number
): Map<string, PlatformCommandState> => {
  const newest = new Map<string, CommandRowLike>();
  for (const row of rows) {
    if (!isPlatformKind(row.kind)) continue;
    const target = stringArg(row.args, row.kind === 'gate' ? 'tenant' : 'app');
    if (target === null) continue;
    const key = platformCommandKey(row.kind, target);
    const seen = newest.get(key);
    if (!seen || row.id > seen.id) newest.set(key, row);
  }
  const states = new Map<string, PlatformCommandState>();
  for (const [key, row] of newest) {
    const age = now - Date.parse(row.applied_at ?? row.at);
    const action = stringArg(row.args, 'action');
    const extra: { action?: 'open' | 'close' } =
      row.kind === 'gate' && action === 'open'
        ? { action: 'open' }
        : row.kind === 'gate' && action === 'close'
          ? { action: 'close' }
          : {};
    if (row.status === 'pending') {
      if (age <= PENDING_MAX_MS)
        states.set(key, {
          state: 'pending',
          since: Date.parse(row.at),
          ...extra
        });
    } else if (row.status === 'refused') {
      if (age <= REFUSED_SHOW_MS)
        states.set(key, {
          state: 'refused',
          note: row.note ?? 'refused',
          ...refusedOf(row),
          ...extra
        });
    } else if (row.status === 'applied' && age <= REFUSED_SHOW_MS)
      states.set(key, { state: 'applied', at: row.applied_at, ...extra });
  }
  return states;
};
