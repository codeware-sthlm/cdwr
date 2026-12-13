const DAY_MS = 24 * 60 * 60 * 1000;

export type Named =
  { name?: string | null; type?: string | null } | null | undefined;

/** A Linear user; `app` is true for an app user such as the queue's own */
export type Person =
  | { id?: string | null; name?: string | null; app?: boolean | null }
  | null
  | undefined;

/** The queue's own Linear app user, `agent_user_id` in guard.jq */
export const AGENT_USER_ID = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';

export type BotActor =
  { name?: string | null; type?: string | null } | null | undefined;

export interface HistoryNode {
  id?: string | null;
  createdAt: string;
  actor?: Person;
  botActor?: BotActor;
  fromState?: Named;
  toState?: Named;
  addedLabels?: Named[] | null;
  removedLabels?: Named[] | null;
  updatedDescription?: boolean | null;
}

export interface CommentNode {
  id?: string | null;
  createdAt: string;
  body?: string | null;
  user?: Person;
  botActor?: BotActor;
}

export interface IssueNode {
  identifier: string;
  history?: { nodes?: HistoryNode[] | null } | null;
  labels?: { nodes?: Named[] | null } | null;
  comments?: { nodes?: CommentNode[] | null } | null;
}

/** Response of the issues query run.sh sends: history, comments and current labels per issue */
export interface LinearActivityResponse {
  data?: { issues?: { nodes?: IssueNode[] | null } | null } | null;
}

/** One line of runs.jsonl; `when` is local `YYYY-MM-DD HH:MM` */
export interface RunRow {
  when: string;
  outcome: string;
  ticket: string;
  detail: string;
}

export interface ActivityEvent {
  /** Stable across edits: Linear's own id where it has one, else derived from the kind, ticket and time */
  id: string;
  at: Date;
  ticket: string;
  actor: string;
  change: string;
  /** The machine that wrote it; Linear's events are shared by every host and carry none */
  host?: string;
}

const COMMENT_LENGTH = 80;

/**
 * Who did it. The agent writes as the queue's own Linear app user, matched by
 * its id as `is_agent` in guard.jq does; another app is named like a person.
 * A bot actor is named by its name, else its type.
 */
export const actorOf = ({
  user,
  actor,
  botActor
}: {
  user?: Person;
  actor?: Person;
  botActor?: BotActor;
}): string => {
  if (user?.id === AGENT_USER_ID || actor?.id === AGENT_USER_ID) return 'agent';
  const bot = botActor?.name ?? botActor?.type;
  if (bot) return bot;
  return user?.name ?? actor?.name ?? 'unknown';
};

const names = (labels: Named[] | null | undefined): string[] =>
  (labels ?? []).flatMap((label) => (label?.name ? [label.name] : []));

/** The ticket carries an `agent:` label now or had one added or removed in its history */
export const everHadAgentLabel = (issue: IssueNode): boolean =>
  [
    ...names(issue.labels?.nodes),
    ...(issue.history?.nodes ?? []).flatMap((n) => [
      ...names(n.addedLabels),
      ...names(n.removedLabels)
    ])
  ].some((name) => name.startsWith('agent:'));

/** One event per history node that moved the status, changed labels or edited the description */
export const historyEvents = (issue: IssueNode): ActivityEvent[] =>
  (issue.history?.nodes ?? []).flatMap((node) => {
    const parts: string[] = [];
    const to = node.toState?.name;
    if (to) {
      const from = node.fromState?.name;
      parts.push(from ? `status ${from} → ${to}` : `status → ${to}`);
    }
    const labels = [
      ...names(node.addedLabels).map((n) => `+${n}`),
      ...names(node.removedLabels).map((n) => `−${n}`)
    ];
    if (labels.length > 0) parts.push(labels.join(' '));
    if (node.updatedDescription === true) parts.push('description edited');
    if (parts.length === 0) return [];
    return [
      {
        id: node.id
          ? `history:${node.id}`
          : `history:${issue.identifier}:${node.createdAt}`,
        at: new Date(node.createdAt),
        ticket: issue.identifier,
        actor: actorOf(node),
        change: parts.join(', ')
      }
    ];
  });

const firstLine = (body: string | null | undefined): string => {
  const line =
    (body ?? '')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l !== '') ?? '';
  return line.length > COMMENT_LENGTH
    ? `${line.slice(0, COMMENT_LENGTH)}…`
    : line;
};

/** One event per comment, as its first line */
export const commentEvents = (issue: IssueNode): ActivityEvent[] =>
  (issue.comments?.nodes ?? []).map((node) => ({
    id: node.id
      ? `comment:${node.id}`
      : `comment:${issue.identifier}:${node.createdAt}`,
    at: new Date(node.createdAt),
    ticket: issue.identifier,
    actor: actorOf(node),
    change: `comment: ${firstLine(node.body)}`
  }));

/** The scheduler's own runs; `when` is local time and rows with an unreadable one are skipped */
export const runEvents = (rows: RunRow[], host: string): ActivityEvent[] =>
  rows.flatMap((row) => {
    const at = new Date(row.when.replace(' ', 'T'));
    if (Number.isNaN(at.getTime())) return [];
    const change = `run: ${row.outcome}${row.detail === '' ? '' : ` — ${row.detail}`}`;
    const ticket = row.ticket === '' ? '—' : row.ticket;
    return [
      {
        // A runs row never changes once written, so its own text is a stable key; the host keeps machines apart
        id: `run:${host}:${at.toISOString()}:${ticket}:${change}`,
        at,
        ticket,
        actor: 'scheduler',
        change,
        host
      }
    ];
  });

/** Everything in the window, newest first, at most `limit`; `dropped` counts what the cap cut */
export const collectEvents = (
  response: LinearActivityResponse,
  rows: RunRow[],
  {
    now,
    windowDays,
    limit,
    host
  }: { now: Date; windowDays: number; limit: number; host: string }
): { events: ActivityEvent[]; dropped: number } => {
  const since = now.getTime() - windowDays * DAY_MS;
  const issues = (response.data?.issues?.nodes ?? []).filter(everHadAgentLabel);
  const inWindow = [
    ...issues.flatMap((issue) => [
      ...historyEvents(issue),
      ...commentEvents(issue)
    ]),
    ...runEvents(rows, host)
  ]
    .filter((e) => e.at.getTime() >= since)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    events: inWindow.slice(0, limit),
    dropped: Math.max(0, inWindow.length - limit)
  };
};

/** One row of the telemetry `activity` table */
export interface ActivityRow {
  event_id: string;
  at: string;
  ticket: string | null;
  actor: 'agent' | 'scheduler' | 'human';
  change: string;
  host: string | null;
}

/** The table keeps three kinds of actor: the agent, the scheduler and everyone else */
const actorKind = (actor: string): ActivityRow['actor'] =>
  actor === 'agent' || actor === 'scheduler' ? actor : 'human';

/** The events shaped for the `activity` table; the scheduler's `—` ticket is none */
export const activityRows = (events: ActivityEvent[]): ActivityRow[] => {
  // One row per id: a merge upsert refuses to touch the same row twice in a batch
  const byId = new Map<string, ActivityRow>();
  for (const e of events) {
    byId.set(e.id, {
      event_id: e.id,
      at: e.at.toISOString(),
      ticket: e.ticket === '—' ? null : e.ticket,
      actor: actorKind(e.actor),
      change: e.change,
      host: e.host ?? null
    });
  }
  return [...byId.values()];
};

export const AREA_KINDS = ['reopen', 'cancel'] as const;

/** One row of the telemetry `area_events` table, as the queue's `area_event` takes it */
export interface AreaEventRow {
  event_id: string;
  kind: (typeof AREA_KINDS)[number];
  at: string;
  ticket: string;
  pr: number | null;
  areas: string[];
  detail: { history: string };
}

/** A ticket's merged PR and areas, one entry of the queue's area-tickets.json */
export interface AreaTicket {
  pr: number | null;
  areas: string[];
  at?: string;
}

/** A person made it: not the agent app user, another app or a bot */
const byPerson = (node: HistoryNode): boolean =>
  node.actor != null &&
  node.actor.app !== true &&
  !node.botActor &&
  actorOf(node) !== 'agent';

const AREA_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A reopen (a person moving a done ticket to a status that is neither done nor
 * canceled) or a cancel (a person moving a ticket to Canceled, not Duplicate) in the
 * last 7 days, on a ticket that ever had an `agent:` label: in its history, now, or a
 * merged agent PR in `areasByTicket`. The ids are stable, so a repeated read sends
 * nothing new.
 */
export const areaHistoryEvents = (
  response: LinearActivityResponse,
  areasByTicket: Record<string, AreaTicket>,
  now: number
): AreaEventRow[] =>
  (response.data?.issues?.nodes ?? []).flatMap((issue) => {
    const nodes = issue.history?.nodes ?? [];
    const known = areasByTicket[issue.identifier];
    const hadAgent = known !== undefined || everHadAgentLabel(issue);
    if (!hadAgent) return [];
    return nodes.flatMap((node): AreaEventRow[] => {
      if (!node.id || Date.parse(node.createdAt) < now - AREA_WINDOW_MS) {
        return [];
      }
      const kind: AreaEventRow['kind'] | undefined =
        node.fromState?.type === 'completed' &&
        node.toState &&
        node.toState.type !== 'completed' &&
        node.toState.type !== 'canceled' &&
        byPerson(node)
          ? 'reopen'
          : node.toState?.type === 'canceled' &&
              node.toState.name === 'Canceled' &&
              byPerson(node)
            ? 'cancel'
            : undefined;
      if (!kind) return [];
      return [
        {
          event_id: `${kind}:${node.id}`,
          kind,
          at: node.createdAt,
          ticket: issue.identifier,
          pr: known?.pr ?? null,
          areas: known?.areas.length ? known.areas : ['other'],
          detail: { history: node.id }
        }
      ];
    });
  });

/** `1 event`, `2 events` */
export const plural = (n: number, noun: string): string =>
  `${n} ${noun}${n === 1 ? '' : 's'}`;
