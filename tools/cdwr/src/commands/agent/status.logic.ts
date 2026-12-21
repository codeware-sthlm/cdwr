import { z } from 'zod';

import {
  IMPLEMENT_OUTCOMES,
  NOTIFY_LEVELS,
  REMOTE_CONTAINER,
  STALE_WATCH_MS,
  WATCH_STATES,
  type WatchSource,
  formatWatchSource,
  queueViewSchema,
  remoteCdwr
} from './agent.logic';
import { type ListenerState, listenerStateShape } from './listen.logic';
import { mirrorHost } from './mirror.logic';
import { excerpt, parseRemoteAnswer } from './remote.logic';

/** The cdwr arguments of the status report of the queue in the container */
export const STATUS_ARGS = ['agent', 'status', '--json'];

/** ssh's arguments for the status report of the queue in the container on `host` */
export const remoteStatus = (host: string): string[] =>
  remoteCdwr(host, STATUS_ARGS);

/** The newest review and whether it carries its own list (`review-own:` in the `--check` output) */
const reviewOwnSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('listed'),
    at: z.string(),
    count: z.number(),
    since: z.string(),
    text: z.string()
  }),
  z.object({
    state: z.literal('empty'),
    at: z.string(),
    since: z.string(),
    text: z.string()
  }),
  z.object({ state: z.literal('not-read'), at: z.string(), text: z.string() }),
  z.object({ state: z.literal('none'), text: z.string() }),
  z.object({ state: z.literal('off'), text: z.string() }),
  z.object({ state: z.literal('unread'), text: z.string() })
]);

export type ReviewOwn = z.infer<typeof reviewOwnSchema>;

const reviewOwnRow = z.object({
  at: z.string(),
  own: z.object({ since: z.string(), count: z.number() }).nullable()
});

/** A timestamp as day and short month in local time, like `20 Nov`; the input itself when it is no date */
const formatDay = (value: string): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** Reads the text after `review-own: ` in the `run.sh --check` output */
export const parseReviewOwn = (text: string): ReviewOwn => {
  const line = text.trim();
  if (line === 'unread') {
    return { state: 'unread', text: 'not read from telemetry' };
  }
  if (line === 'none') return { state: 'none', text: 'no review stored' };
  if (line === 'off') return { state: 'off', text: 'telemetry off' };
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    json = undefined;
  }
  const row = reviewOwnRow.safeParse(json);
  if (!row.success) {
    return { state: 'unread', text: `unreadable: ${excerpt(line)}` };
  }
  const { at, own } = row.data;
  const day = formatDay(at);
  if (own === null) {
    return { state: 'not-read', at, text: `${day} · not read` };
  }
  const since = formatDay(own.since);
  return own.count > 0
    ? {
        state: 'listed',
        at,
        count: own.count,
        since: own.since,
        text: `${day} · ${own.count} on its own since ${since}`
      }
    : {
        state: 'empty',
        at,
        since: own.since,
        text: `${day} · none since ${since}`
      };
};

/** `ruleset-drift.json`: the hold list's `kernel, ruleset:` globs no pattern of main's ruleset covers */
const rulesetDriftShape = z.union([
  z.object({
    at: z.string().optional(),
    missing: z.array(z.string())
  }),
  // The rules or the hold list were not read that tick
  z.object({ at: z.string(), unread: z.literal(true) })
]);

/** Exactly what the status table reads; `localReport` must produce it, so a missing or renamed field fails to compile (an extra local field does not) */
const reportShape = z.object({
  job: z.discriminatedUnion('loaded', [
    z.object({
      loaded: z.literal(true),
      running: z.boolean(),
      runs: z.number().optional(),
      lastExitCode: z.number().optional(),
      script: z.string().optional(),
      intervalSeconds: z.number().optional()
    }),
    z.object({ loaded: z.literal(false) })
  ]),
  /** Optional so a status from an older container still parses; absent means here */
  scheduler: z.enum(['here', 'elsewhere']).optional(),
  paused: z.boolean(),
  notifyLevel: z.enum(NOTIFY_LEVELS),
  /** Optional so a status from an older container still parses; set only while the mute is in force */
  notifyMuteUntil: z.string().optional(),
  host: z.enum(['launchd', 'container']),
  linearAuth: z.enum(['app', 'key', 'none']),
  linearAuthSource: z.enum([
    'app-env',
    'app-file',
    'key-env',
    'key-file',
    'keychain-possible',
    'none'
  ]),
  mirror: z.string().nullable(),
  script: z.enum(['missing', 'current', 'stale', 'no-source']),
  installedAny: z.boolean(),
  watching: z.array(
    z.object({
      ticket: z.string(),
      pr: z.number(),
      state: z.enum(WATCH_STATES)
    })
  ),
  worktree: z.object({ path: z.string(), exists: z.boolean() }),
  lastScheduled: z.object({ at: z.string(), message: z.string() }).nullable(),
  lockState: z.enum(['free', 'held', 'stale']),
  lock: z.string(),
  implement: z.object({
    spent: z.number().optional(),
    cap: z.number(),
    // Absent from a container on an older image
    capSource: z.enum(['file', 'env', 'default']).optional(),
    // Absent from a container on an older image
    budget: z.number().optional(),
    // Epoch seconds while a session limit holds claude runs; absent from an older image
    limitedUntil: z.number().optional(),
    last: z
      .object({
        when: z.string(),
        outcome: z.enum(IMPLEMENT_OUTCOMES),
        ticket: z.string()
      })
      .optional()
  }),
  // This month's chat spend against its cap; absent from a container on an older image
  chat: z
    .object({
      spent: z.number(),
      cap: z.number(),
      capSource: z.enum(['file', 'default']),
      // The per-turn budget a turn must still fit under the cap; absent from an older image
      budget: z.number().optional()
    })
    .optional(),
  next: z
    .object({
      kind: z.enum(['idle', 'ready', 'busy', 'skip', 'unknown']),
      tickets: z.array(z.string()),
      text: z.string()
    })
    .nullable(),
  attended: z
    .object({
      kind: z.enum(['running', 'run', 'idle', 'unknown']),
      ticket: z.string().optional(),
      text: z.string()
    })
    .nullable(),
  linear: z
    .object({
      kind: z.enum(['ok', 'missing', 'unknown']),
      text: z.string()
    })
    .nullable()
    .optional(),
  suggest: z
    .object({
      kind: z.enum(['due', 'done', 'early', 'skipped', 'off', 'unknown']),
      text: z.string()
    })
    .nullable(),
  // Absent from a container on an older image
  devlog: z
    .object({
      kind: z.enum(['due', 'done', 'early', 'off', 'unknown']),
      text: z.string()
    })
    .nullable()
    .optional(),
  // Absent from a container on an older image
  review: z
    .object({
      kind: z.enum(['requested', 'due', 'done', 'early', 'off', 'unknown']),
      text: z.string()
    })
    .nullable()
    .optional(),
  // Absent from a container on an older image
  reviewOwn: reviewOwnSchema.optional(),
  queueView: queueViewSchema.or(z.literal('malformed')).nullable(),
  // Absent from a container on an older image, and null without a listener file
  listener: listenerStateShape.nullable().optional(),
  // Absent from a container on an older image, and null without a ruleset-drift file
  rulesetDrift: rulesetDriftShape.nullable().optional(),
  // Absent from a container on an older image, and null when the check printed none
  watchSource: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('local') }),
      z.object({
        kind: z.literal('remote'),
        host: z.string(),
        at: z.string(),
        ageMs: z.number()
      }),
      z.object({ kind: z.literal('fallback') }),
      z.object({ kind: z.literal('unknown') })
    ])
    .nullable()
    .optional(),
  // Absent from a container on an older image
  limit: z
    .object({ value: z.number(), source: z.enum(['file', 'default']) })
    .optional()
});

/** The `limit` row's text: the PR limit and whether the desk set it */
export const formatLimit = (limit: {
  value: number;
  source: 'file' | 'default';
}): string =>
  `${limit.value}, ${limit.source === 'file' ? 'set from the desk' : 'default'}`;

/** The `watch` row of an attended-only machine: where its watch state came from, warning when that is not a fresh remote row */
export const watchRow = (
  source: WatchSource | null | undefined
): { ok: boolean | 'warn'; detail: string } => {
  if (!source) return { ok: 'warn', detail: 'not reported by the check' };
  switch (source.kind) {
    case 'remote': {
      const stale = source.ageMs > STALE_WATCH_MS;
      return {
        ok: stale ? 'warn' : true,
        detail: `${formatWatchSource(source)}${stale ? ', stale' : ''}`
      };
    }
    case 'fallback':
      return {
        ok: 'warn',
        detail: `${formatWatchSource(source)}; the local file is never refreshed here`
      };
    case 'local':
      return {
        ok: 'warn',
        detail: `${formatWatchSource(source)}; nothing refreshes it here`
      };
    case 'unknown':
      return {
        ok: 'warn',
        detail: 'reported in a form status does not read'
      };
  }
};

/** The rows an attended-only machine shows; the others describe a scheduler it does not run */
const ATTENDED_ROWS: ReadonlySet<string> = new Set([
  'scheduler',
  'notify',
  'Linear auth',
  'Heartbeat mirror',
  'attended',
  'linear tools',
  'queue view',
  'session',
  // wait.sh reads the machine's own limit file, so an attended session follows it
  'limit',
  // The PRs the watch state knows, and where that state comes from
  'watching',
  'watch',
  'next',
  'held',
  'blocked',
  'refused',
  'deploy hold',
  'parked',
  'renovate',
  'on your table'
]);

/**
 * Whether the status row `check` shows for a machine with this scheduler. An attended-only machine
 * shows `scripts` once copies are installed, since `agent_linear` signs with the installed `lib.sh`
 */
export const showsRow = (
  scheduler: RemoteReport['scheduler'],
  check: string,
  scriptsInstalled = false
): boolean =>
  scheduler !== 'elsewhere' ||
  ATTENDED_ROWS.has(check) ||
  (check === 'scripts' && scriptsInstalled);

/** The `scheduler` row of an attended-only machine; `mirror` is the mirror target, if one is set */
export const schedulerRow = (
  mirror: string | null
): { ok: boolean | 'warn'; detail: string } => {
  const host = mirrorHost(mirror);
  return host
    ? { ok: true, detail: `runs on ${host}; cdwr agent status --host ${host}` }
    : {
        ok: 'warn',
        detail: 'not on this machine; cdwr agent status --host <host>'
      };
};

/** The summary of an attended-only machine whose rows hold no failure */
export const attendedSummary = (mirror: string | null): string =>
  `Attended only; the scheduler runs ${mirrorHost(mirror) ? `on ${mirrorHost(mirror)}` : 'elsewhere'}`;

/**
 * The summary line: an attended-only machine says so only when its rows hold no warning
 * or failure, otherwise the normal counts show
 */
export const statusSummary = (
  scheduler: RemoteReport['scheduler'],
  mirror: string | null,
  problems: number,
  warnings: number
): string =>
  problems > 0
    ? `${problems} thing(s) need attention`
    : scheduler === 'elsewhere' && warnings === 0
      ? attendedSummary(mirror)
      : warnings > 0
        ? `Loaded, with ${warnings} thing(s) worth a look`
        : 'The queue is healthy';

/** The checkout the script's `--check` runs against; this one when an attended-only machine has no planner checkout */
export const checkRepoOf = (
  scheduler: RemoteReport['scheduler'],
  worktree: { path: string; exists: boolean },
  root: string
): string =>
  scheduler === 'elsewhere' && !worktree.exists ? root : worktree.path;

export type RemoteReport = z.infer<typeof reportShape>;

/** What `cdwr agent status --json` printed, as far as it can be read */
export type RemoteAnswer =
  | { kind: 'report'; report: RemoteReport }
  | { kind: 'failed'; message: string; hint?: string }
  | { kind: 'skew'; paths: string[]; line: string }
  | { kind: 'none' };

/** The answer in `cdwr agent status --json` output; any envelope without a report reads as none */
export const parseRemoteStatus = (stdout: string): RemoteAnswer => {
  const answer = parseRemoteAnswer(stdout, reportShape);
  switch (answer.kind) {
    case 'result':
      return { kind: 'report', report: answer.result };
    case 'nothing':
    case 'plan':
      return { kind: 'none' };
    default:
      return answer;
  }
};

/** The message for an answer that holds no report */
export const unreadableStatus = (host: string, stdout: string): string =>
  `The status answer from ${host} could not be read: ${excerpt(stdout) || '(empty)'}`;

/** The message for a report whose shape differs from this cdwr's */
export const skewedStatus = (
  host: string,
  paths: string[],
  line: string
): string =>
  `The status report from ${host} differs from this cdwr's (${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ', ...' : ''}); likely the Mac and the NUC run different versions, so \`cdwr agent attend\` and \`cdwr agent deploy --host ${host}\`. Answer starts: ${excerpt(line)}`;

/** The command that clears a stale lock, which holds its owner's pid: plain locally, through ssh when the report came from `host` */
export const rmLockCommand = (
  lock: string,
  host: string | undefined
): string =>
  host
    ? `ssh ${host} docker exec ${REMOTE_CONTAINER} rm -rf ${lock}`
    : `rm -rf ${lock}`;

/** What to do about scripts that differ from the repo's, per kind of host */
export const staleScriptsHint = (host: 'launchd' | 'container'): string =>
  host === 'container'
    ? 're-deploy with `cdwr agent deploy --host <nuc>` from the Mac'
    : 're-run `cdwr agent install`';

export type { ListenerState } from './listen.logic';

/** The listener file's text as a state; null when absent or unreadable */
export const parseListener = (
  text: string | undefined
): ListenerState | null => {
  if (text === undefined) return null;
  try {
    const parsed = listenerStateShape.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/** The ruleset globs of the hold list main's ruleset doesn't cover, as run.sh's ruleset_drift_note writes it */
export type RulesetDrift = z.infer<typeof rulesetDriftShape>;

/** The ruleset-drift file's text as a drift; null when absent or malformed */
export const parseRulesetDrift = (
  text: string | undefined
): RulesetDrift | null => {
  if (text === undefined) return null;
  try {
    const parsed = rulesetDriftShape.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/** The `ruleset` row: whether main's ruleset covers the ruleset globs of the hold list, else those it doesn't */
export const rulesetRow = (
  drift: RulesetDrift
): { ok: boolean | 'warn'; detail: string } => {
  if ('unread' in drift)
    return {
      ok: 'warn',
      detail: `main's rules or the hold list were not read (${drift.at})`
    };
  if (drift.missing.length === 0)
    return { ok: true, detail: 'covers the ruleset lines of the hold list' };
  return {
    ok: 'warn',
    detail: `does not cover these ruleset lines of the hold list: ${drift.missing.join(', ')}`
  };
};

/** The listener counts as live while its heartbeat is younger than this */
export const LISTENER_STALE_MS = 2 * 60_000;

/** The `job` row of the container loop, from the listener file at `now` */
export const formatContainerJob = (
  listener: ListenerState | null | undefined,
  now: Date,
  intervalMinutes: number,
  fallbackMinutes: number
): { ok: boolean | 'warn'; detail: string } => {
  if (!listener)
    return {
      ok: true,
      detail: `polling every ${intervalMinutes} min (no listener)`
    };
  const beat = Date.parse(listener.lastBeat);
  if (listener.state === 'live' && now.getTime() - beat < LISTENER_STALE_MS)
    return {
      ok: true,
      detail: `live (events), fallback every ${fallbackMinutes} min`
    };
  const since = new Date(
    listener.state === 'down' ? listener.since : listener.lastBeat
  );
  const at = Number.isNaN(since.getTime())
    ? 'unknown'
    : since.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  return {
    ok: 'warn',
    detail: `polling every ${intervalMinutes} min (listener down since ${at})`
  };
};
