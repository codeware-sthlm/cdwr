// Web APIs only, so the same file runs in Deno on Supabase and under vitest
import {
  NOTE_MAX,
  TICKET,
  isProposalKind,
  parseDoneArgs,
  parseProposalArgs
} from '../_shared/command-args.ts';
import { deviceFor, parseTokens } from '../_shared/device.ts';
import { keyHeaders } from '../_shared/keys.ts';

export { deviceFor, parseTokens, sha256 } from '../_shared/device.ts';

export const KINDS = [
  'pause',
  'resume',
  'run',
  'limit',
  'plan-hold',
  'abandon',
  'snooze',
  'wake',
  'copilot',
  'merge',
  'rerun',
  'review',
  'dismiss',
  'restart',
  'gate',
  'notify',
  'drop',
  'done',
  'guard',
  'rollback',
  'guard-decline',
  'gap-dismiss',
  'gap-restore',
  'seen',
  'triage',
  'idea-accept',
  'idea-decline',
  'chat-file',
  'chat-edit',
  'refine-accept',
  'ready',
  'later',
  'later-clear',
  'pile',
  'dismiss-batch',
  'sentry-dismiss',
  'apply-retry',
  'command-dismiss'
] as const;
export type Kind = (typeof KINDS)[number];

/** The words a No on a suggestion card carries, as the suggest-improvement skill reads them back */
export const DISCARD_WORDS = [
  'not worth it',
  'wrong direction',
  'later',
  'already decided'
] as const;
export type DiscardWord = (typeof DISCARD_WORDS)[number];

/** The reasons a Dismiss on a Sentry card carries, as triage-sentry reads them back */
export const SENTRY_REASONS = ['expected', "won't fix", 'not a bug'] as const;
export type SentryReason = (typeof SENTRY_REASONS)[number];

/** The notify dial's levels, as `cdwr agent notify` takes them */
export const NOTIFY_LEVELS = ['urgent', 'action', 'all'] as const;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];

/**
 * The row kinds a snooze may record: the Waiting on you kinds, as the desk's WaitRow names them,
 * and `sentry`, a Sentry card snoozed until its issue recurs
 */
export const ROW_KINDS = [
  'review',
  'hand-offs',
  'question',
  'plan',
  'ready to label',
  'idea',
  'approved',
  'sentry'
] as const;
export type RowKind = (typeof ROW_KINDS)[number];

/** The areas a guard command may set, as guard.jq names them */
export const GUARD_AREAS = [
  'skills',
  'agents',
  'queue',
  'desk',
  'cms',
  'headless'
] as const;
export type GuardArea = (typeof GUARD_AREAS)[number];

/** The levels an area may be set to */
export const GUARD_LEVELS = ['self-merge', 'hold'] as const;
export type GuardLevel = (typeof GUARD_LEVELS)[number];

/** A hold's glob: the same rule as guard.jq's guard_glob_ok */
const GLOB = /^[A-Za-z0-9._@+*?-][A-Za-z0-9._@+*?/-]*$/;
const GLOB_MAX = 200;
const REASON_MAX = 200;

/**
 * A review finding's id, `<kind>:<ticket>:<8 hex>`, or a flow finding's, `flow-<rule>:flow:<8 hex>`,
 * which names no ticket; the lib's own check is not importable in Deno
 */
const FINDING = /^[a-z0-9-]+:(COD-\d+|flow):[0-9a-f]{8}$/;
/** A refinement proposal's id, `<kind>:<ticket>:<8 hex>`; it always names a ticket */
const PROPOSAL = /^[a-z0-9-]+:COD-[0-9]{1,9}:[0-9a-f]{8}$/;
/** An audit gap's id, `<ticket>:<kind>`, as watch.jq's `gap` builds it */
const GAP = /^COD-[0-9]{1,9}:[a-z0-9-]{1,60}$/;
/** A chat thread's id, as gen_random_uuid() writes it */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

/** The most items one dismiss-batch takes */
const BATCH_MAX = 25;

/** A valid calendar date written YYYY-MM-DD */
const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
  );
};

/** A pile or batch reason trimmed, or null when empty, over REASON_MAX or holding a control character */
const cleanReason = (value: unknown): string | null => {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value))
    return null;
  const text = value.trim();
  return text === '' || text.length > REASON_MAX ? null : text;
};

/** The marks a `seen` command may move */
export const MARK_KEYS = ['activity'] as const;
export type MarkKey = (typeof MARK_KEYS)[number];

/** How far past the server clock a mark may lie, for a device whose clock runs ahead */
export const MARK_SKEW_MS = 60 * 1000;

/** The PR limit, and the plan hold's background and work thresholds (one range for both), as the desk allows them */
export const RANGES = {
  limit: { min: 1, max: 20, integer: true },
  'plan-hold': { min: 10, max: 100, integer: true }
} as const satisfies Record<
  Extract<Kind, 'limit' | 'plan-hold'>,
  { min: number; max: number; integer: boolean }
>;

/** A queue_state row older than this means no scheduler applies commands there any more */
export const STALE_MS = 2 * 60 * 60 * 1000;

/** A review is refused when the newest one is younger than this; the scheduler checks the same hour */
export const REVIEW_GAP_MS = 60 * 60 * 1000;

/** The session states the launch guard treats as holding the queue */
const OPEN_STATES = ['alive', 'waiting'];

export type Command = {
  host: string;
  kind: Kind;
  /**
   * `value` for limit; `background` and `work`, whole percents, for plan-hold; `session` for abandon, the session the desk showed; `ticket` for
   * snooze and wake, with the row's `kind` and newest gate event `eventAt` for snooze; `ticket`
   * and `pr` for copilot, merge and rerun; `finding` and an optional `note` for dismiss, `finding` alone for refine-accept; `ticket`, `item`
   * and an optional `note` for drop, `ticket` and `item` for done; `tenant`, `app`
   * and a `sha` or null for restart and rollback; `tenant` and `action` for gate; `level` and a future
   * `muteUntil` or null for notify; `op` with a `glob` and `reason`, a `glob`, or an `area` and
   * `level` for guard; `id`, the suggestion's, for guard-decline; `gap` and an optional `note`
   * for gap-dismiss, `gap` alone for gap-restore; `key` and `at`, the time seen up to, for seen;
   * `shortId`, a Sentry issue's, for triage; `ticket` for idea-accept, with a discard `word` for
   * idea-decline; `thread` and its ticket-draft `event` for chat-file, and its ticket-edit `event` for
   * chat-edit, never the draft or the edit itself, since anon reads this table; `ticket` for ready and later-clear, with `until` (a date or
   * null) and the ticket's `updatedAt` for later; `op` add with `ticket` and `reason`, or remove
   * with `ticket`, for pile; `items`, each a `ticket` and `reason`, for dismiss-batch; `ticket` and
   * a `reason` from SENTRY_REASONS for sentry-dismiss; `ticket` for apply-retry; `command`, a
   * desk_commands row id, for command-dismiss
   */
  args: {
    thread?: string;
    event?: number;
    key?: MarkKey;
    at?: string;
    op?: 'hold-add' | 'hold-remove' | 'area' | 'add' | 'remove';
    until?: string | null;
    updatedAt?: string;
    items?: { ticket: string; reason: string }[];
    glob?: string;
    reason?: string;
    area?: GuardArea;
    tenant?: string;
    app?: string;
    sha?: string | null;
    action?: 'open' | 'close';
    finding?: string;
    gap?: string;
    item?: string;
    note?: string | null;
    value?: number;
    background?: number;
    work?: number;
    session?: string;
    ticket?: string;
    pr?: number;
    kind?: RowKind;
    eventAt?: string | null;
    level?: NotifyLevel | GuardLevel;
    muteUntil?: string | null;
    id?: number;
    command?: number;
    shortId?: string;
    word?: DiscardWord;
  };
};

export type Status = 'pending' | 'applied' | 'refused';

export type CommandRow = Command & {
  at: string;
  actor: string;
  status: Status;
  applied_at: string | null;
  note: string | null;
};

export type HandlerOptions = {
  /** `{device: hex sha256 of its token}`, as JSON */
  tokens: string | undefined;
  supabaseUrl: string | undefined;
  serviceKey: string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** The secret `desk_guard` checks; without it guard commands are stored refused */
  guardToken: string | undefined;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isKind = (value: unknown): value is Kind =>
  typeof value === 'string' && (KINDS as readonly string[]).includes(value);

/** The command, or why it is malformed */
export const parseCommand = (payload: unknown): Command | string => {
  if (!isRecord(payload)) return 'Not an object';
  const { host, kind, args } = payload;
  if (typeof host !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(host))
    return 'Bad host';
  if (kind === 'cap' || kind === 'chat-cap')
    return "retired: the plan's windows hold launches now";
  if (!isKind(kind)) return 'Bad kind';
  if (kind === 'abandon' && isRecord(args) && 'session' in args) {
    const session = args['session'];
    if (
      Object.keys(args).length !== 1 ||
      typeof session !== 'string' ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(session)
    )
      return 'abandon takes only a session id';
    return { host, kind, args: { session } };
  }
  if (kind === 'idea-accept') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket)
    )
      return 'idea-accept takes only a ticket';
    return { host, kind, args: { ticket } };
  }
  if (kind === 'idea-decline') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    const word = isRecord(args) ? args['word'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 2 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      typeof word !== 'string' ||
      !(DISCARD_WORDS as readonly string[]).includes(word)
    )
      return `idea-decline takes a ticket and a word: ${DISCARD_WORDS.join(', ')}`;
    return { host, kind, args: { ticket, word: word as DiscardWord } };
  }
  if (kind === 'sentry-dismiss') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    const reason = isRecord(args) ? args['reason'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 2 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      typeof reason !== 'string' ||
      !(SENTRY_REASONS as readonly string[]).includes(reason)
    )
      return `sentry-dismiss takes a ticket and a reason: ${SENTRY_REASONS.join(', ')}`;
    return { host, kind, args: { ticket, reason: reason as SentryReason } };
  }
  if (kind === 'apply-retry') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket)
    )
      return 'apply-retry takes a ticket';
    return { host, kind, args: { ticket } };
  }
  if (kind === 'command-dismiss') {
    const target = isRecord(args) ? args['command'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof target !== 'number' ||
      !Number.isSafeInteger(target) ||
      target < 1
    )
      return 'command-dismiss takes a command id';
    return { host, kind, args: { command: target } };
  }
  if (kind === 'chat-file') {
    const thread = isRecord(args) ? args['thread'] : undefined;
    const event = isRecord(args) ? args['event'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 2 ||
      typeof thread !== 'string' ||
      !UUID.test(thread) ||
      typeof event !== 'number' ||
      !Number.isSafeInteger(event) ||
      event < 1
    )
      return 'chat-file takes a thread id and a ticket-draft event id';
    return { host, kind, args: { thread, event } };
  }
  if (kind === 'chat-edit') {
    const thread = isRecord(args) ? args['thread'] : undefined;
    const event = isRecord(args) ? args['event'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 2 ||
      typeof thread !== 'string' ||
      !UUID.test(thread) ||
      typeof event !== 'number' ||
      !Number.isSafeInteger(event) ||
      event < 1
    )
      return 'chat-edit takes a thread id and a ticket-edit event id';
    return { host, kind, args: { thread, event } };
  }
  if (kind === 'wake') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket)
    )
      return 'wake takes only a ticket';
    return { host, kind, args: { ticket } };
  }
  // rerun takes the args of copilot and merge but is not a kind a chat may propose
  if (kind === 'rerun') {
    const parsed = parseProposalArgs('copilot', args);
    return typeof parsed === 'string'
      ? 'rerun takes a ticket and a PR number'
      : { host, kind, ...parsed };
  }
  // done takes drop's ticket and item without a note, and is not a kind a chat may propose
  if (kind === 'done') {
    const parsed = parseDoneArgs(args);
    return typeof parsed === 'string' ? parsed : { host, kind, ...parsed };
  }
  // The kinds a chat may propose have their rules in one file the desk reads too
  if (isProposalKind(kind)) {
    const parsed = parseProposalArgs(kind, args);
    return typeof parsed === 'string' ? parsed : { host, kind, ...parsed };
  }
  if (kind === 'dismiss') {
    const message = `dismiss takes a finding id and a note of at most ${NOTE_MAX} characters`;
    if (!isRecord(args)) return message;
    const { finding, note } = args;
    if (
      Object.keys(args).some((k) => !['finding', 'note'].includes(k)) ||
      typeof finding !== 'string' ||
      !FINDING.test(finding) ||
      (note !== undefined && note !== null && typeof note !== 'string')
    )
      return message;
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length > NOTE_MAX) return message;
    return {
      host,
      kind,
      args: { finding, note: text === '' ? null : text }
    };
  }
  if (kind === 'refine-accept') {
    const message = 'refine-accept takes a refinement proposal id';
    if (!isRecord(args)) return message;
    const { finding } = args;
    if (
      Object.keys(args).some((k) => k !== 'finding') ||
      typeof finding !== 'string' ||
      !PROPOSAL.test(finding)
    )
      return message;
    return { host, kind, args: { finding } };
  }
  if (kind === 'ready' || kind === 'later-clear') {
    const ticket = isRecord(args) ? args['ticket'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket)
    )
      return `${kind} takes only a ticket`;
    return { host, kind, args: { ticket } };
  }
  if (kind === 'later') {
    const message =
      'later takes a ticket, a date as YYYY-MM-DD or null, and the ticket’s updatedAt as a UTC time';
    if (!isRecord(args)) return message;
    const { ticket, until = null, updatedAt } = args;
    if (
      Object.keys(args).some(
        (k) => !['ticket', 'until', 'updatedAt'].includes(k)
      ) ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      (until !== null && !isDate(until)) ||
      typeof updatedAt !== 'string' ||
      !ISO_TIME.test(updatedAt) ||
      Number.isNaN(Date.parse(updatedAt))
    )
      return message;
    return {
      host,
      kind,
      args: {
        ticket,
        until: until as string | null,
        updatedAt: new Date(updatedAt).toISOString()
      }
    };
  }
  if (kind === 'pile') {
    const message =
      'pile takes add with a ticket and a reason, or remove with a ticket';
    if (!isRecord(args)) return message;
    const { op, ticket } = args;
    const keys = Object.keys(args);
    if (typeof ticket !== 'string' || !TICKET.test(ticket)) return message;
    if (op === 'add') {
      const reason = cleanReason(args['reason']);
      if (keys.length !== 3 || reason === null) return message;
      return { host, kind, args: { op, ticket, reason } };
    }
    if (op === 'remove' && keys.length === 2)
      return { host, kind, args: { op, ticket } };
    return message;
  }
  if (kind === 'dismiss-batch') {
    const message = `dismiss-batch takes 1 to ${BATCH_MAX} items, each a ticket once and a reason`;
    if (!isRecord(args) || Object.keys(args).length !== 1) return message;
    const raw = args['items'];
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > BATCH_MAX)
      return message;
    const items: { ticket: string; reason: string }[] = [];
    for (const entry of raw) {
      if (!isRecord(entry) || Object.keys(entry).length !== 2) return message;
      const { ticket } = entry;
      const reason = cleanReason(entry['reason']);
      if (
        typeof ticket !== 'string' ||
        !TICKET.test(ticket) ||
        reason === null ||
        items.some((item) => item.ticket === ticket)
      )
        return message;
      items.push({ ticket, reason });
    }
    return { host, kind, args: { items } };
  }
  if (kind === 'gap-dismiss') {
    const message = `gap-dismiss takes a gap id and a note of at most ${NOTE_MAX} characters`;
    if (!isRecord(args)) return message;
    const { gap, note } = args;
    if (
      Object.keys(args).some((k) => !['gap', 'note'].includes(k)) ||
      typeof gap !== 'string' ||
      !GAP.test(gap) ||
      (note !== undefined && note !== null && typeof note !== 'string')
    )
      return message;
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length > NOTE_MAX || /[\r\n]/.test(text)) return message;
    return { host, kind, args: { gap, note: text === '' ? null : text } };
  }
  if (kind === 'gap-restore') {
    const gap = isRecord(args) ? args['gap'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof gap !== 'string' ||
      !GAP.test(gap)
    )
      return 'gap-restore takes only a gap id';
    return { host, kind, args: { gap } };
  }
  if (kind === 'seen') {
    const message = 'seen takes a mark key and a time no later than now';
    if (!isRecord(args)) return message;
    const { key, at } = args;
    if (
      Object.keys(args).length !== 2 ||
      typeof key !== 'string' ||
      !(MARK_KEYS as readonly string[]).includes(key) ||
      typeof at !== 'string' ||
      !ISO_TIME.test(at) ||
      Number.isNaN(Date.parse(at)) ||
      Date.parse(at) > Date.now() + MARK_SKEW_MS
    )
      return message;
    return {
      host,
      kind,
      args: { key: key as MarkKey, at: new Date(at).toISOString() }
    };
  }
  if (kind === 'guard') {
    const message =
      'guard takes hold-add with a glob and a reason, hold-remove with a glob, or area with an area and a level';
    if (!isRecord(args)) return message;
    const { op } = args;
    const keys = Object.keys(args);
    const globOk = (glob: unknown): glob is string =>
      typeof glob === 'string' && glob.length <= GLOB_MAX && GLOB.test(glob);
    if (op === 'hold-add') {
      const { glob, reason } = args;
      if (
        keys.length !== 3 ||
        !globOk(glob) ||
        typeof reason !== 'string' ||
        // eslint-disable-next-line no-control-regex
        /[\u0000-\u001f\u007f]/.test(reason)
      )
        return message;
      const text = reason.trim();
      if (text === '' || text.length > REASON_MAX) return message;
      return { host, kind, args: { op, glob, reason: text } };
    }
    if (op === 'hold-remove') {
      const { glob } = args;
      if (keys.length !== 2 || !globOk(glob)) return message;
      return { host, kind, args: { op, glob } };
    }
    if (op === 'area') {
      const { area, level } = args;
      if (
        keys.length !== 3 ||
        typeof area !== 'string' ||
        !(GUARD_AREAS as readonly string[]).includes(area) ||
        typeof level !== 'string' ||
        !(GUARD_LEVELS as readonly string[]).includes(level)
      )
        return message;
      return {
        host,
        kind,
        args: { op, area: area as GuardArea, level: level as GuardLevel }
      };
    }
    return message;
  }
  if (kind === 'guard-decline') {
    const id = isRecord(args) ? args['id'] : undefined;
    if (
      !isRecord(args) ||
      Object.keys(args).length !== 1 ||
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id < 1
    )
      return 'guard-decline takes only a suggestion id';
    return { host, kind, args: { id } };
  }
  if (kind === 'snooze') {
    const message = 'snooze takes a ticket, a row kind and a gate time or null';
    if (!isRecord(args)) return message;
    const { ticket, kind: rowKind, eventAt = null } = args;
    if (
      Object.keys(args).some(
        (k) => !['ticket', 'kind', 'eventAt'].includes(k)
      ) ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      typeof rowKind !== 'string' ||
      !(ROW_KINDS as readonly string[]).includes(rowKind) ||
      (eventAt !== null &&
        (typeof eventAt !== 'string' ||
          !ISO_TIME.test(eventAt) ||
          Number.isNaN(Date.parse(eventAt))))
    )
      return message;
    return {
      host,
      kind,
      args: {
        ticket,
        kind: rowKind as RowKind,
        eventAt: eventAt === null ? null : new Date(eventAt).toISOString()
      }
    };
  }
  if (kind === 'notify') {
    const message = 'notify takes a level: urgent, action or all';
    if (!isRecord(args)) return message;
    const { level, muteUntil = null } = args;
    if (
      Object.keys(args).some((k) => !['level', 'muteUntil'].includes(k)) ||
      typeof level !== 'string' ||
      !(NOTIFY_LEVELS as readonly string[]).includes(level)
    )
      return message;
    if (muteUntil !== null) {
      if (
        typeof muteUntil !== 'string' ||
        !ISO_TIME.test(muteUntil) ||
        Number.isNaN(Date.parse(muteUntil))
      )
        return 'notify takes a mute time as a UTC time or null';
      if (Date.parse(muteUntil) <= Date.now())
        return 'notify takes a mute time in the future';
    }
    return {
      host,
      kind,
      args: {
        level: level as NotifyLevel,
        muteUntil: muteUntil === null ? null : new Date(muteUntil).toISOString()
      }
    };
  }
  if (kind === 'plan-hold') {
    const range = RANGES['plan-hold'];
    const message = `plan-hold takes background and work from ${range.min} to ${range.max}`;
    if (!isRecord(args) || Object.keys(args).length !== 2) return message;
    const { background, work } = args;
    if (
      typeof background !== 'number' ||
      typeof work !== 'number' ||
      !Number.isInteger(background) ||
      !Number.isInteger(work) ||
      background < range.min ||
      background > range.max ||
      work < range.min ||
      work > range.max
    )
      return message;
    if (background > work) return 'plan-hold takes background at most work';
    return { host, kind, args: { background, work } };
  }
  if (kind !== 'limit') {
    if (
      args !== undefined &&
      !(isRecord(args) && Object.keys(args).length === 0)
    )
      return `${kind} takes no args`;
    return { host, kind, args: {} };
  }
  const value = isRecord(args) ? args['value'] : undefined;
  const range = RANGES[kind];
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (range.integer && !Number.isInteger(value)) ||
    value < range.min ||
    value > range.max
  )
    return `${kind} takes a value from ${range.min} to ${range.max}`;
  return { host, kind, args: { value } };
};

const guardText = ({ args }: Command): string =>
  args.op === 'hold-add'
    ? `hold added on ${args.glob}`
    : args.op === 'hold-remove'
      ? `hold removed from ${args.glob}`
      : `${args.area} area set to ${args.level}`;

/** The activity line for a command applied or refused here */
export const changeText = (
  command: Command,
  device: string,
  status: Exclude<Status, 'pending'>,
  note: string | null,
  ticket: string | null
): string =>
  status === 'refused'
    ? `${command.kind} refused from the desk (${device}): ${note ?? 'no reason'}`
    : command.kind === 'snooze'
      ? `snoozed ${ticket} from the desk (${device})`
      : command.kind === 'wake'
        ? `woke ${ticket} from the desk (${device})`
        : command.kind === 'copilot' ||
            command.kind === 'merge' ||
            command.kind === 'rerun'
          ? command.kind === 'rerun'
            ? `rerun of the failed checks on PR ${command.args.pr} asked from the desk (${device})`
            : `${command.kind} for ${ticket} asked from the desk (${device})`
          : command.kind === 'restart'
            ? `restart of ${command.args.app} asked from the desk (${device})`
            : command.kind === 'rollback'
              ? `rollback of ${command.args.app} asked from the desk (${device})`
              : command.kind === 'gate'
                ? `gate ${command.args.action} for ${command.args.tenant} asked from the desk (${device})`
                : command.kind === 'review'
                  ? `review asked on ${command.host} from the desk (${device})`
                  : command.kind === 'notify'
                    ? `notify dial set to ${command.args.level}${command.args.muteUntil ? `, muted until ${command.args.muteUntil}` : ''} from the desk (${device})`
                    : command.kind === 'dismiss'
                      ? `dismissed ${command.args.finding} from the desk (${device})`
                      : command.kind === 'drop'
                        ? `drop of an item on ${ticket} asked from the desk (${device})`
                        : command.kind === 'done'
                          ? `done of an item on ${ticket} asked from the desk (${device})`
                          : command.kind === 'guard'
                            ? `${guardText(command)} from the desk (${device})`
                            : command.kind === 'guard-decline'
                              ? `guard suggestion ${command.args.id} declined from the desk (${device})`
                              : command.kind === 'gap-dismiss'
                                ? `dismissed gap ${command.args.gap} from the desk (${device})`
                                : command.kind === 'gap-restore'
                                  ? `restored gap ${command.args.gap} from the desk (${device})`
                                  : command.kind === 'triage'
                                    ? `triage of ${command.args.shortId} asked on ${command.host} from the desk (${device})`
                                    : command.kind === 'idea-accept'
                                      ? `yes to ${ticket} asked from the desk (${device})`
                                      : command.kind === 'idea-decline'
                                        ? `no to ${ticket} (${command.args.word}) asked from the desk (${device})`
                                        : command.kind === 'refine-accept'
                                          ? `accepted ${command.args.finding} from the desk (${device})`
                                          : command.kind === 'ready'
                                            ? `ready for ${ticket} asked from the desk (${device})`
                                            : command.kind === 'later'
                                              ? `set ${ticket} aside${command.args.until ? ` until ${command.args.until}` : ''} from the desk (${device})`
                                              : command.kind === 'later-clear'
                                                ? `brought ${ticket} back from the desk (${device})`
                                                : command.kind === 'pile'
                                                  ? `${command.args.op === 'add' ? 'put' : 'took'} ${ticket} ${command.args.op === 'add' ? 'on' : 'off'} the dismiss pile from the desk (${device})`
                                                  : command.kind ===
                                                      'dismiss-batch'
                                                    ? `dismiss of ${command.args.items?.length ?? 0} tickets asked from the desk (${device})`
                                                    : command.kind ===
                                                        'chat-file'
                                                      ? `filing of chat draft ${command.args.event} asked on ${command.host} from the desk (${device})`
                                                      : command.kind ===
                                                          'chat-edit'
                                                        ? `applying of chat edit ${command.args.event} asked on ${command.host} from the desk (${device})`
                                                        : command.kind ===
                                                            'sentry-dismiss'
                                                          ? `dismiss of ${ticket} (${command.args.reason}) asked from the desk (${device})`
                                                          : command.kind ===
                                                              'apply-retry'
                                                            ? `retry of ${ticket}'s apply list asked on ${command.host} from the desk (${device})`
                                                            : command.kind ===
                                                                'command-dismiss'
                                                              ? `dismissal of refused command ${command.args.command} from the desk (${device})`
                                                              : command.kind ===
                                                                  'plan-hold'
                                                                ? `plan hold set to background ${command.args.background}%, work ${command.args.work}% from the desk (${device})`
                                                                : `abandoned ${ticket ?? 'the open session'} on ${command.host} from the desk (${device})`;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type'
};

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' }
  });

type QueueSession = { id: string | null; ticket: string | null };

export const createHandler = ({
  tokens,
  supabaseUrl,
  serviceKey,
  guardToken,
  fetch,
  now = () => Date.now(),
  log = (line) => console.log(JSON.stringify(line))
}: HandlerOptions) => {
  const base = `${(supabaseUrl ?? '').replace(/\/$/, '')}/rest/v1`;
  const rest = (
    path: string,
    init: { method: string; body?: unknown; prefer?: string }
  ): Promise<Response> =>
    fetch(`${base}/${path}`, {
      method: init.method,
      headers: {
        ...keyHeaders(serviceKey ?? ''),
        'Content-Type': 'application/json',
        ...(init.prefer ? { Prefer: init.prefer } : {})
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });

  const read = async <T>(path: string): Promise<T[]> => {
    const res = await rest(path, { method: 'GET' });
    if (!res.ok) throw new Error(`read ${res.status}`);
    const rows: unknown = await res.json();
    return Array.isArray(rows) ? (rows as T[]) : [];
  };

  /**
   * The host's queue_state row: unknown when absent or older than STALE_MS. Abandon takes a
   * stale row too, since a silent host is the one whose session needs ending.
   */
  const queueSession = async (
    host: string,
    stale: boolean
  ): Promise<{ known: boolean; session: QueueSession | null }> => {
    const rows = await read<{ at: unknown; view: unknown }>(
      `queue_state?host=eq.${encodeURIComponent(host)}&select=at,view`
    );
    const at = typeof rows[0]?.at === 'string' ? Date.parse(rows[0].at) : NaN;
    if (!(now() - at <= (stale ? Infinity : STALE_MS)))
      return { known: false, session: null };
    const view = rows[0].view;
    const session =
      isRecord(view) && isRecord(view['session']) ? view['session'] : null;
    if (!session || !OPEN_STATES.includes(String(session['state'])))
      return { known: true, session: null };
    const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
    return {
      known: true,
      session: { id: text(session['id']), ticket: text(session['ticket']) }
    };
  };

  /**
   * Applies a command and stores its row in one transaction: `desk_abandon` ends the session,
   * `desk_snooze` and `desk_wake` set and remove the ticket's snooze, `desk_dismiss` records a
   * dismissed finding, `desk_guard` writes the guard config, `desk_guard_decline` declines a
   * guard suggestion, `desk_gap_dismiss` and `desk_gap_restore` set and remove a gap's dismissal,
   * `desk_seen` moves a desk mark forward, `desk_refine_accept` records an accepted refinement
   * proposal, `desk_later` and `desk_later_clear` set a Not ready card aside and bring it back,
   * `desk_pile_add` and `desk_pile_remove` fill and empty the dismiss pile
   */
  const rpc = async (
    name:
      | 'desk_abandon'
      | 'desk_snooze'
      | 'desk_wake'
      | 'desk_dismiss'
      | 'desk_guard'
      | 'desk_guard_decline'
      | 'desk_gap_dismiss'
      | 'desk_gap_restore'
      | 'desk_seen'
      | 'desk_refine_accept'
      | 'desk_later'
      | 'desk_later_clear'
      | 'desk_pile_add'
      | 'desk_pile_remove',
    body: Record<string, unknown>
  ): Promise<{ id: number; status: Status; note: string | null }> => {
    const res = await rest(`rpc/${name}`, { method: 'POST', body });
    if (!res.ok) throw new Error(`${name} ${res.status}`);
    const [row] = (await res.json()) as {
      id: number;
      status: Status;
      note: string | null;
    }[];
    if (typeof row?.id !== 'number') throw new Error(`${name} returned no id`);
    return row;
  };

  /** Stores a command as it is, returning its id, or null when a unique index refused it */
  const tryInsert = async (row: CommandRow): Promise<number | null> => {
    const res = await rest('desk_commands?select=id', {
      method: 'POST',
      body: row,
      prefer: 'return=representation'
    });
    if (res.status === 409) return null;
    if (!res.ok) throw new Error(`desk_commands ${res.status}`);
    const [stored] = (await res.json()) as { id: number }[];
    if (typeof stored?.id !== 'number')
      throw new Error('desk_commands returned no id');
    return stored.id;
  };

  /** Stores a command as it is, returning its id */
  const insert = async (row: CommandRow): Promise<number> => {
    const id = await tryInsert(row);
    if (id === null) throw new Error('desk_commands 409');
    return id;
  };

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });

    const table = parseTokens(tokens);
    if (!table || !supabaseUrl || !serviceKey) {
      log({ event: 'not configured' });
      return reply(500, { error: 'Not configured' });
    }

    const device = await deviceFor(table, request.headers.get('authorization'));
    if (!device) {
      log({ event: 'refused', reason: 'token' });
      return reply(401, { error: 'Bad token' });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'Not JSON' });
    }
    const command = parseCommand(payload);
    if (typeof command === 'string') {
      log({ event: 'refused', reason: 'malformed', device });
      return reply(400, { error: command });
    }

    const at = new Date(now()).toISOString();
    let status: Status = 'pending';
    let note: string | null = null;
    let ticket: string | null = null;
    try {
      let id: number;
      if (command.kind === 'dismiss') {
        // A dismissal belongs to a finding, not a host, so a silent host doesn't refuse it
        const finding = command.args.finding ?? '';
        ticket = /:(COD-\d+):/.exec(finding)?.[1] ?? null;
        ({ id, status, note } = await rpc('desk_dismiss', {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_finding: finding,
          p_note: command.args.note ?? null
        }));
      } else if (command.kind === 'refine-accept') {
        // An accept belongs to a proposal, not a host, so a silent host doesn't refuse it. The RPC
        // looks the proposal up and leaves a cancel, merge or re-parent pending for refine_pass
        const finding = command.args.finding ?? '';
        ticket = /:(COD-\d+):/.exec(finding)?.[1] ?? null;
        ({ id, status, note } = await rpc('desk_refine_accept', {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_finding: finding
        }));
      } else if (
        command.kind === 'later' ||
        command.kind === 'later-clear' ||
        command.kind === 'pile'
      ) {
        // A set-aside card and a pile entry belong to a ticket, not a host, so a silent host
        // doesn't refuse them
        ticket = command.args.ticket ?? null;
        const params = {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_ticket: ticket
        };
        ({ id, status, note } =
          command.kind === 'later'
            ? await rpc('desk_later', {
                ...params,
                p_until: command.args.until ?? null,
                p_updated_at: command.args.updatedAt
              })
            : command.kind === 'later-clear'
              ? await rpc('desk_later_clear', params)
              : command.args.op === 'add'
                ? await rpc('desk_pile_add', {
                    ...params,
                    p_reason: command.args.reason
                  })
                : await rpc('desk_pile_remove', params));
      } else if (
        command.kind === 'gap-dismiss' ||
        command.kind === 'gap-restore'
      ) {
        // A gap belongs to the queue, not a host, so a silent host doesn't refuse its dismissal
        const gap = command.args.gap ?? '';
        ticket = /^(COD-\d+):/.exec(gap)?.[1] ?? null;
        const params = {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_gap: gap
        };
        ({ id, status, note } =
          command.kind === 'gap-dismiss'
            ? await rpc('desk_gap_dismiss', {
                ...params,
                p_note: command.args.note ?? null
              })
            : await rpc('desk_gap_restore', params));
      } else if (command.kind === 'seen') {
        // A mark belongs to the desk, not a host, so a silent host doesn't refuse it
        ({ id, status, note } = await rpc('desk_seen', {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_key: command.args.key,
          p_mark: command.args.at
        }));
      } else if (command.kind === 'guard') {
        // The guard config belongs to the repo, not a host, so a silent host doesn't refuse it
        if (!guardToken) {
          status = 'refused';
          note = 'guard writes are not set up';
          id = await insert({
            ...command,
            at,
            actor: device,
            status,
            applied_at: null,
            note
          });
        } else {
          const { op, ...args } = command.args;
          ({ id, status, note } = await rpc('desk_guard', {
            p_token: guardToken,
            p_host: command.host,
            p_actor: device,
            p_at: at,
            p_op: op,
            p_args: args
          }));
        }
      } else if (command.kind === 'guard-decline') {
        // A decline belongs to the repo, as the guard config does, and needs no token: it only
        // stops a proposal and never changes a level
        ({ id, status, note } = await rpc('desk_guard_decline', {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_id: command.args.id
        }));
      } else if (command.kind === 'snooze' || command.kind === 'wake') {
        // A snooze belongs to a ticket, not a host: no scheduler applies it, so a silent host
        // doesn't refuse it
        ticket = command.args.ticket ?? null;
        const params = {
          p_host: command.host,
          p_actor: device,
          p_at: at,
          p_ticket: ticket
        };
        ({ id, status, note } =
          command.kind === 'snooze'
            ? await rpc('desk_snooze', {
                ...params,
                p_kind: command.args.kind,
                p_event_at: command.args.eventAt ?? null
              })
            : await rpc('desk_wake', params));
      } else if (command.kind === 'command-dismiss') {
        // A refused command is the desk's own row, so no scheduler applies this and a silent host
        // doesn't refuse it
        const target = command.args.command ?? 0;
        const [named] = await read<{
          id: unknown;
          host: unknown;
          status: unknown;
          kind: unknown;
          args: unknown;
        }>(`desk_commands?id=eq.${target}&select=id,host,status,kind,args`);
        if (!named) {
          status = 'refused';
          note = `no command ${target}`;
        } else if (named.host !== command.host) {
          status = 'refused';
          note = `command ${target} is on ${String(named.host)}`;
        } else if (named.status !== 'refused') {
          status = 'refused';
          note = `command ${target} is not refused`;
        } else {
          status = 'applied';
          const namedTicket = isRecord(named.args)
            ? named.args['ticket']
            : undefined;
          if (typeof namedTicket === 'string') ticket = namedTicket;
        }
        id = await insert({
          ...command,
          at,
          actor: device,
          status,
          applied_at: status === 'applied' ? at : null,
          note
        });
      } else {
        const { known, session } = await queueSession(
          command.host,
          command.kind === 'abandon'
        );
        if (
          command.kind === 'copilot' ||
          command.kind === 'merge' ||
          command.kind === 'rerun' ||
          command.kind === 'drop' ||
          command.kind === 'done' ||
          command.kind === 'idea-accept' ||
          command.kind === 'idea-decline' ||
          command.kind === 'sentry-dismiss' ||
          command.kind === 'apply-retry' ||
          command.kind === 'ready'
        )
          ticket = command.args.ticket ?? null;
        if (!known) {
          status = 'refused';
          note = `no scheduler reports from ${command.host}`;
        }

        // One review an hour: the newest stored one decides, the scheduler checks its own stamp too
        if (known && command.kind === 'review') {
          const [latest] = await read<{ at: unknown }>(
            'reviews?select=at&order=at.desc&limit=1'
          );
          const ranAt =
            typeof latest?.at === 'string' ? Date.parse(latest.at) : NaN;
          if (now() - ranAt < REVIEW_GAP_MS) {
            status = 'refused';
            note = `a review ran at ${new Date(ranAt).toISOString().slice(11, 16)} UTC`;
          }
        }

        // A chat-file points at a ticket draft in its thread; the host reads the draft from there
        if (known && command.kind === 'chat-file') {
          const drafts = await read<{ id: unknown }>(
            `chat_events?select=id&id=eq.${command.args.event}&thread=eq.${command.args.thread}&kind=eq.ticket-draft`
          );
          if (drafts.length === 0) {
            status = 'refused';
            note = `no ticket draft ${command.args.event} in that thread`;
          } else {
            // A second press, or a second device, never files the same draft twice
            const filed = await read<{ id: unknown }>(
              `desk_commands?select=id&kind=eq.chat-file&status=in.(pending,applied)&args->>event=eq.${command.args.event}&limit=1`
            );
            if (filed.length > 0) {
              status = 'refused';
              note = `ticket draft ${command.args.event} is already sent`;
            }
          }
        }

        // A chat-edit points at a ticket-edit card in its thread; the host reads the edit from there
        if (known && command.kind === 'chat-edit') {
          const edits = await read<{ id: unknown }>(
            `chat_events?select=id&id=eq.${command.args.event}&thread=eq.${command.args.thread}&kind=eq.ticket-edit`
          );
          if (edits.length === 0) {
            status = 'refused';
            note = `no ticket edit ${command.args.event} in that thread`;
          } else {
            // A second press, or a second device, never applies the same edit twice
            const applied = await read<{ id: unknown }>(
              `desk_commands?select=id&kind=eq.chat-edit&status=in.(pending,applied)&args->>event=eq.${command.args.event}&limit=1`
            );
            if (applied.length > 0) {
              status = 'refused';
              note = `ticket edit ${command.args.event} is already sent`;
            }
          }
        }

        // The desk names the session it showed; one the host has since replaced is not abandoned
        const expected = command.args.session;
        if (
          known &&
          command.kind === 'abandon' &&
          expected !== undefined &&
          session?.id !== expected
        ) {
          status = 'refused';
          note = 'the session changed; check the host again';
        }

        if (known && command.kind === 'abandon' && status === 'pending') {
          ticket = session?.ticket ?? null;
          ({ id, status, note } = await rpc('desk_abandon', {
            p_host: command.host,
            p_actor: device,
            p_at: at,
            p_session: session?.id ?? null
          }));
        } else {
          const row = {
            ...command,
            at,
            actor: device,
            status,
            applied_at: null,
            note
          };
          const stored = await tryInsert(row);
          // Only chat-file and chat-edit have a unique index: another press took the draft or the edit since the check
          if (
            stored === null &&
            (command.kind === 'chat-file' || command.kind === 'chat-edit')
          ) {
            status = 'refused';
            note =
              command.kind === 'chat-file'
                ? `ticket draft ${command.args.event} is already sent`
                : `ticket edit ${command.args.event} is already sent`;
            id = await insert({ ...row, status, note });
          } else if (stored === null) throw new Error('desk_commands 409');
          else id = stored;
        }
      }

      // The command is stored either way; a missing activity row is only logged. A mark logs
      // none: the desk sends one a minute while Activity shows, which would only flood it
      if (status !== 'pending' && command.kind !== 'seen')
        try {
          const activity = await rest('activity?on_conflict=event_id', {
            method: 'POST',
            body: {
              event_id: `desk:${id}`,
              at,
              ticket,
              actor: 'human',
              change: changeText(command, device, status, note, ticket),
              host: command.host
            },
            prefer: 'resolution=merge-duplicates,return=minimal'
          });
          if (!activity.ok)
            log({ event: 'activity failed', status: activity.status, id });
        } catch (error) {
          log({
            event: 'activity failed',
            reason: error instanceof Error ? error.message : String(error),
            id
          });
        }

      log({
        event: status,
        kind: command.kind,
        host: command.host,
        device,
        id
      });
      return reply(status === 'pending' ? 202 : 200, { id, status, note });
    } catch (error) {
      log({
        event: 'write failed',
        reason: error instanceof Error ? error.message : String(error)
      });
      return reply(500, { error: 'Write failed' });
    }
  };
};
