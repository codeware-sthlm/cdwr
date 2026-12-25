import { basename, dirname, join } from 'node:path';

export type Role = 'planning' | 'implementing' | 'orchestrating' | 'chat';

/** `other` is a Claude project outside this repo */
export type HourRole = Role | 'other';

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** One assistant reply, reduced to what the numbers need */
export interface Reply {
  id?: string;
  timestamp: string;
  role: HourRole;
  ticket: string;
  model: string;
  speed?: string;
  tokens: Tokens;
}

export interface UsageRow {
  role: HourRole;
  model: string;
  tokens: Tokens;
  cost: number | null;
}

export interface DayRow extends UsageRow {
  day: string;
}

export interface TicketRow extends UsageRow {
  ticket: string;
}

export interface Totals {
  cost: number;
  tokens: Tokens;
  byModel: Array<{ model: string; tokens: Tokens; cost: number | null }>;
  unpricedModels: string[];
}

export interface Aggregate {
  days: DayRow[];
  tickets: TicketRow[];
  totals: Totals;
}

/** How Claude Code names a project directory after its cwd */
export const encodeProjectPath = (p: string): string =>
  p.replace(/[^a-zA-Z0-9]/g, '-');

/** The checkout every worktree of the repo is named after: `…/codeware-cod-533` → `…/codeware` */
export const familyBase = (root: string): string =>
  join(dirname(root), basename(root).replace(/-.*$/, ''));

/** Whether a project directory belongs to the repo or one of its worktrees */
export const countsDir = (dirName: string, base: string): boolean => {
  const encoded = encodeProjectPath(base);
  return dirName === encoded || dirName.startsWith(`${encoded}-`);
};

/**
 * Subagents implement and sessions orchestrate. In the planner checkout (`<base>-agent`) a session
 * that never ran `session.sh register` plans (plan-only runs, `/suggest-improvement`), and so do
 * its subagents. `registered` is the session's own, or the parent's for a subagent. A desk chat
 * thread, and its subagents, is `chat` before any of that.
 */
export const roleOf = ({
  dirName,
  base,
  subagent,
  registered = false,
  chat = false
}: {
  dirName: string;
  base: string;
  subagent: boolean;
  registered?: boolean;
  chat?: boolean;
}): Role => {
  if (chat) return 'chat';
  if (dirName === `${encodeProjectPath(base)}-agent` && !registered) {
    return 'planning';
  }
  return subagent ? 'implementing' : 'orchestrating';
};

export const ticketOf = (gitBranch: string | undefined): string => {
  const match = /^cod-(\d+)/i.exec(gitBranch ?? '');
  return match ? `COD-${match[1]}` : 'unattributed';
};

/** From `timestamp` on the session holds `ticket`; `null` is `session.sh ticket -` */
export interface TicketMark {
  timestamp: string;
  ticket: string | null;
}

/** What a session's own transcript says about it, from the lines `session.sh` printed */
export interface SessionMarks {
  registered: boolean;
  tickets: TicketMark[];
  /** The first ticket the session wrote to in Linear, see `wroteTicketIn` */
  wrote?: string;
}

/**
 * The ticket one assistant message writes to: the first `UpdateIssue` by `issue.id` or
 * `PostComment` on an issue by `target.id`, or an older `save_issue` by `id` or `save_comment` by
 * `issueId`, naming a `COD-n` or a uuid `ids` maps to one. A create, a reply to a comment and any
 * other tool name none.
 */
export const wroteTicketIn = (
  content: unknown,
  ids: ReadonlyMap<string, string> = new Map()
): string | undefined => {
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue;
    const tool = block.name.split('__').pop();
    const id =
      tool === 'save_issue'
        ? block.input?.id
        : tool === 'save_comment'
          ? block.input?.issueId
          : tool === 'UpdateIssue'
            ? block.input?.issue?.id
            : tool === 'PostComment' && block.input?.target?.type === 'Issue'
              ? block.input.target.id
              : undefined;
    if (typeof id !== 'string') continue;
    const match = /^COD-(\d+)$/i.exec(id);
    if (match) return `COD-${match[1]}`;
    const mapped = ids.get(id);
    if (mapped) return mapped;
  }
  return undefined;
};

/**
 * The `COD-n` an assistant message reads with a `RetrieveEntities` call for exactly one issue,
 * by the call's `tool_use` id, to match with the result that holds the issue's uuid
 */
export const retrievedTicketsIn = (content: unknown): Map<string, string> => {
  const found = new Map<string, string>();
  if (!Array.isArray(content)) return found;
  for (const block of content) {
    if (
      block?.type !== 'tool_use' ||
      typeof block.id !== 'string' ||
      !String(block.name).endsWith('RetrieveEntities')
    ) {
      continue;
    }
    const entities = block.input?.entities;
    if (!Array.isArray(entities) || entities.length !== 1) continue;
    const { type, id } = entities[0] ?? {};
    const match =
      type === 'Issue' && typeof id === 'string'
        ? /^COD-(\d+)$/i.exec(id)
        : null;
    if (match) found.set(block.id, `COD-${match[1]}`);
  }
  return found;
};

/** The uuid a `RetrieveEntities` result names first, as `"id":"<uuid>"` */
export const issueUuidIn = (text: string): string | undefined =>
  /"id":\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i.exec(
    text
  )?.[1];

/** The `session.sh` markers in one tool result's stdout; the last ticket line wins, as in the hook */
export const marksIn = (
  stdout: string
): { registered: boolean; ticket?: string | null } => {
  let registered = false;
  let ticket: string | null | undefined;
  for (const line of stdout.split('\n')) {
    if (line === 'registered work-queue session') registered = true;
    const match = /^work-queue ticket (COD-\d+|-)$/.exec(line);
    if (match) ticket = match[1] === '-' ? null : match[1];
  }
  return ticket === undefined ? { registered } : { registered, ticket };
};

/**
 * The ticket in hand at a moment: undefined before the first marker, so the caller falls back
 * on the git branch, and `null` after a clear, when the session holds no ticket
 */
export const ticketAt = (
  marks: TicketMark[],
  timestamp: string
): string | null | undefined => {
  const at = Date.parse(timestamp);
  let ticket: string | null | undefined;
  for (const mark of marks) {
    if (Date.parse(mark.timestamp) > at) break;
    ticket = mark.ticket;
  }
  return ticket;
};

/** `claude-haiku-4-5-20251001` → `claude-haiku-4-5` */
export const normaliseModel = (id: string): string => id.replace(/-\d{8}$/, '');

/**
 * One reply per message id, requestId as the fallback. A reply is written
 * several times while it streams and early records carry partial output, so
 * the one with the most output wins.
 */
export const dedupeReplies = <
  T extends { id?: string; requestId?: string; output: number }
>(
  records: T[]
): T[] => {
  const kept = new Map<string, T>();
  const loose: T[] = [];
  for (const record of records) {
    const key = record.id ?? record.requestId;
    if (key === undefined) {
      loose.push(record);
      continue;
    }
    const seen = kept.get(key);
    if (!seen || record.output > seen.output) kept.set(key, record);
  }
  return [...kept.values(), ...loose];
};

/** When PRICES was taken from the claude-api skill's pricing reference */
export const PRICES_DATE = '2026-09-25';

// Prices per million tokens. cacheWrite5m = 1.25× input, cacheWrite1h = 2× input.
export const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number }
> = {
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1 }
};

/** Fast mode doubles every rate */
export const FAST_FACTOR = 2;

export const totalTokens = (t: Tokens): number =>
  t.input + t.output + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;

const noTokens = (): Tokens => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0
});

const addTokens = (into: Tokens, t: Tokens): void => {
  into.input += t.input;
  into.output += t.output;
  into.cacheRead += t.cacheRead;
  into.cacheWrite5m += t.cacheWrite5m;
  into.cacheWrite1h += t.cacheWrite1h;
};

/** API-equivalent dollars at full precision, or undefined for a model without a price */
export const costOf = (
  model: string,
  tokens: Tokens,
  speed?: string
): number | undefined => {
  const price = PRICES[model];
  if (!price) return undefined;
  const factor = speed === 'fast' ? FAST_FACTOR : 1;
  const perToken =
    (tokens.input * price.input +
      tokens.output * price.output +
      tokens.cacheRead * price.cacheRead +
      tokens.cacheWrite5m * price.input * 1.25 +
      tokens.cacheWrite1h * price.input * 2) /
    1_000_000;
  return perToken * factor;
};

const cents = (n: number): number => Math.round(n * 100) / 100;

interface Sum {
  tokens: Tokens;
  cost: number;
  priced: boolean;
}

const add = (sums: Map<string, Sum>, key: string, reply: Reply): void => {
  const cost = costOf(reply.model, reply.tokens, reply.speed);
  const sum = sums.get(key) ?? { tokens: noTokens(), cost: 0, priced: true };
  addTokens(sum.tokens, reply.tokens);
  if (cost === undefined) sum.priced = false;
  else sum.cost += cost;
  sums.set(key, sum);
};

// Rows keep full precision: callers sum them per day, role and ticket before rounding
const finish = (sum: Sum): { tokens: Tokens; cost: number | null } => ({
  tokens: sum.tokens,
  cost: sum.priced ? sum.cost : null
});

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `YYYY-MM-DD` in local time, the day the Desk's other charts use */
export const localDay = (timestamp: string): string => {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** `2026-10-07 00:13` in local time, for the tables */
export const localMinute = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Sums replies since a moment by day, by ticket and overall; cents only at output */
export const aggregate = (
  replies: Reply[],
  {
    since,
    dayOf = (timestamp) => timestamp.slice(0, 10)
  }: { since: Date; dayOf?: (timestamp: string) => string }
): Aggregate => {
  const kept = replies.filter((r) => new Date(r.timestamp) >= since);
  const days = new Map<string, Sum>();
  const tickets = new Map<string, Sum>();
  const models = new Map<string, Sum>();
  for (const reply of kept) {
    const day = dayOf(reply.timestamp);
    add(days, [day, reply.role, reply.model].join('\t'), reply);
    add(tickets, [reply.ticket, reply.role, reply.model].join('\t'), reply);
    add(models, reply.model, reply);
  }

  const rows = (sums: Map<string, Sum>) =>
    [...sums.entries()]
      .sort(([a], [b]) => byText(a, b))
      .map(([key, sum]) => ({ parts: key.split('\t'), ...finish(sum) }));

  const byModel = rows(models).map(({ parts, tokens, cost }) => ({
    model: parts[0],
    tokens,
    cost
  }));
  let cost = 0;
  const tokens = noTokens();
  for (const [model, sum] of models) {
    addTokens(tokens, sum.tokens);
    if (PRICES[model]) cost += sum.cost;
  }

  return {
    days: rows(days).map(({ parts, tokens, cost }) => ({
      day: parts[0],
      role: parts[1] as HourRole,
      model: parts[2],
      tokens,
      cost
    })),
    tickets: rows(tickets).map(({ parts, tokens, cost }) => ({
      ticket: parts[0],
      role: parts[1] as HourRole,
      model: parts[2],
      tokens,
      cost
    })),
    totals: {
      cost: cents(cost),
      tokens,
      byModel,
      unpricedModels: byModel.filter((m) => m.cost === null).map((m) => m.model)
    }
  };
};

export const ROLES: Role[] = [
  'planning',
  'orchestrating',
  'implementing',
  'chat'
];

const isRole = (role: HourRole): role is Role => ROLES.includes(role as Role);

/** One row of the telemetry `usage` table */
export interface UsageTelemetryRow {
  day: string;
  ticket: string | null;
  model: string;
  role: Role;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  host: string;
}

/**
 * Day, ticket, model and role rows for the telemetry table. `aggregate` sums by day and
 * by ticket separately, so each ticket's replies go through it on their own. Input counts
 * everything the model read (fresh, cached and cache writes); an unpriced model costs 0.
 */
export const usageRows = (
  replies: Reply[],
  {
    since,
    host,
    dayOf = (timestamp) => timestamp.slice(0, 10)
  }: { since: Date; host: string; dayOf?: (timestamp: string) => string }
): UsageTelemetryRow[] => {
  const byTicket = new Map<string, Reply[]>();
  for (const reply of replies) {
    const bucket = byTicket.get(reply.ticket);
    if (bucket) bucket.push(reply);
    else byTicket.set(reply.ticket, [reply]);
  }
  return [...byTicket.entries()]
    .sort(([a], [b]) => byText(a, b))
    .flatMap(([ticket, list]) =>
      aggregate(list, { since, dayOf }).days.flatMap((d) =>
        !isRole(d.role)
          ? []
          : [
              {
                day: d.day,
                ticket: ticket === 'unattributed' ? null : ticket,
                model: d.model,
                role: d.role,
                input_tokens:
                  d.tokens.input +
                  d.tokens.cacheRead +
                  d.tokens.cacheWrite5m +
                  d.tokens.cacheWrite1h,
                output_tokens: d.tokens.output,
                cache_read_tokens: d.tokens.cacheRead,
                cache_write_tokens:
                  d.tokens.cacheWrite5m + d.tokens.cacheWrite1h,
                cost_usd: d.cost ?? 0,
                host
              }
            ]
      )
    );
};

/**
 * Local midnight `days` days back. Rows are upserted by day, so the window must start on a
 * day boundary: a start mid-day would overwrite its first day with a partial sum.
 */
export const wholeDaysSince = (now: Date, days: number): Date =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);

/** The whole UTC hour of a timestamp, as an ISO string */
export const hourOf = (timestamp: string): string => {
  const d = new Date(timestamp);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
};

/**
 * The whole UTC hour `hours` hours back. Rows are upserted by hour, so the window must start
 * on an hour boundary: a start mid-hour would overwrite its first hour with a partial sum.
 */
export const wholeHoursSince = (now: Date, hours: number): Date => {
  const start = new Date(now);
  start.setUTCMinutes(0, 0, 0);
  return new Date(start.getTime() - hours * 3_600_000);
};

/** One row of the telemetry `usage_hours` table */
export interface UsageHourRow {
  hour: string;
  host: string;
  model: string;
  role: HourRole;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
}

/** Hour, model and role rows over every Claude project; sums as `usageRows` does */
export const hourRows = (
  replies: Reply[],
  { since, host }: { since: Date; host: string }
): UsageHourRow[] => {
  const sums = new Map<string, Sum>();
  for (const reply of replies) {
    if (new Date(reply.timestamp) < since) continue;
    add(
      sums,
      [hourOf(reply.timestamp), reply.role, reply.model].join('\t'),
      reply
    );
  }
  return [...sums.entries()]
    .map(([key, sum]) => {
      const [hour, role, model] = key.split('\t');
      return { hour, role: role as HourRole, model, ...finish(sum) };
    })
    .sort(
      (a, b) =>
        byText(a.hour, b.hour) ||
        byText(a.role, b.role) ||
        byText(a.model, b.model)
    )
    .map((r) => ({
      hour: r.hour,
      host,
      model: r.model,
      role: r.role,
      input_tokens:
        r.tokens.input +
        r.tokens.cacheRead +
        r.tokens.cacheWrite5m +
        r.tokens.cacheWrite1h,
      output_tokens: r.tokens.output,
      cache_read_tokens: r.tokens.cacheRead,
      cache_write_tokens: r.tokens.cacheWrite5m + r.tokens.cacheWrite1h,
      cost_usd: r.cost ?? 0
    }));
};
