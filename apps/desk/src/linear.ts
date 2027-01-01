import { z } from 'zod';

import { DAY_MS } from './desk/format';

const ENDPOINT = 'https://api.linear.app/graphql';
const TEAM = 'Codeware';
export const OPEN_STATES = [
  'triage',
  'backlog',
  'unstarted',
  'started'
] as const;
/** Done, Canceled and Duplicate: the state types Linear closes a ticket with */
export const CLOSED_STATES = ['completed', 'canceled', 'duplicate'] as const;
export const IDEA_LABEL = 'agent-idea';
export const SENTRY_LABEL = 'sentry';
export const IDEA_WINDOW_DAYS = 60;
export const CLOSED_WINDOW_DAYS = 30;
export const SENTRY_WINDOW_DAYS = 180;
/** Days of finished tickets one read of the Done list covers. */
export const DONE_WINDOW_DAYS = 90;

export type LinearErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'network'
  | 'bad_response'
  | 'tool_error';

export class LinearError extends Error {
  readonly code: LinearErrorCode;
  /** When a rate limit lifts (ms epoch), when Linear said so */
  readonly resetAt: number | null;

  constructor(
    code: LinearErrorCode,
    message: string,
    resetAt: number | null = null
  ) {
    super(message);
    this.name = 'LinearError';
    this.code = code;
    this.resetAt = resetAt;
  }
}

type RateLimit = { resetAt: number | null; limit: string | null };

/**
 * When Linear lets the key back in, and which limit ran out: `Retry-After` (seconds or an
 * HTTP date) first, else the earliest `X-RateLimit-*-Reset` (epoch ms) of a limit at 0.
 */
export const readRateLimit = (headers: Headers, now: number): RateLimit => {
  const spent = (['requests', 'complexity'] as const).flatMap((limit) => {
    const name = limit === 'requests' ? 'Requests' : 'Complexity';
    const remaining = headers.get(`X-RateLimit-${name}-Remaining`);
    const reset = Number(headers.get(`X-RateLimit-${name}-Reset`));
    return remaining?.trim() && Number(remaining) <= 0 && reset > 0
      ? [{ limit, resetAt: reset }]
      : [];
  });
  const earliest =
    spent.length === 0
      ? { resetAt: null, limit: null }
      : spent.reduce((a, b) => (b.resetAt < a.resetAt ? b : a));
  const retryAfter = headers.get('Retry-After');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const at = Number.isFinite(seconds)
      ? now + seconds * 1000
      : Date.parse(retryAfter);
    if (Number.isFinite(at)) return { resetAt: at, limit: earliest.limit };
  }
  return earliest;
};

const rateLimited = (headers: Headers, now: number, message: string) => {
  const { resetAt, limit } = readRateLimit(headers, now);
  return new LinearError(
    'rate_limited',
    limit ? `${message} (${limit})` : message,
    resetAt
  );
};

/** What a Linear error means to the person, for the settings sheet and the row notes alike */
export const linearMessage = (error: LinearError): string =>
  error.code === 'unauthorized'
    ? 'Linear rejected this key.'
    : error.code === 'forbidden'
      ? 'This Linear key is read-only; labelling needs a key with write scope.'
      : error.code === 'network'
        ? "Can't reach Linear. Check the connection."
        : error.message;

const statusTypeSchema = z.enum([...OPEN_STATES, ...CLOSED_STATES]);

const issueNodeSchema = z.object({
  identifier: z.string(),
  title: z.string(),
  priority: z.number().int().min(0).max(4),
  url: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullish(),
  canceledAt: z.string().nullish(),
  state: z.object({ name: z.string(), type: statusTypeSchema }),
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
  prReady: z.object({ nodes: z.array(z.object({ id: z.string() })) }).nullish()
});

const issuePageSchema = z.object({
  issues: z.object({
    nodes: z.array(issueNodeSchema),
    pageInfo: z.object({
      hasNextPage: z.boolean(),
      endCursor: z.string().nullable()
    })
  })
});

const issueSummarySchema = z.object({
  issue: issueNodeSchema
    .extend({
      archivedAt: z.string().nullish(),
      trashed: z.boolean().nullish()
    })
    .nullable()
});

const issueDetailSchema = z.object({
  issue: z.object({
    description: z.string().nullable(),
    inverseRelations: z.object({
      nodes: z.array(
        z.object({
          type: z.string(),
          issue: z.object({ identifier: z.string() })
        })
      )
    }),
    attachments: z.object({
      nodes: z.array(z.object({ url: z.string(), updatedAt: z.string() }))
    })
  })
});

const commentsSchema = z.object({
  issue: z.object({
    comments: z.object({
      nodes: z.array(z.object({ body: z.string(), createdAt: z.string() }))
    })
  })
});

const viewerSchema = z.object({
  viewer: z.object({ id: z.string(), name: z.string() })
});

const labelLookupSchema = z.object({
  issueLabels: z.object({
    nodes: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        team: z.object({ name: z.string() }).nullable()
      })
    )
  })
});

const issueIdSchema = z.object({ issue: z.object({ id: z.string() }) });

const issueUpdateSchema = z.object({
  issueUpdate: z.object({ success: z.boolean() })
});

const envelopeSchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        extensions: z
          .object({ code: z.string().optional() })
          .passthrough()
          .optional()
      })
    )
    .optional()
});

export type StatusType = z.infer<typeof statusTypeSchema>;
export type OpenStatusType = (typeof OPEN_STATES)[number];
export type ClosedStatusType = (typeof CLOSED_STATES)[number];

/** True for a closed state type; a state the desk doesn't know counts as open */
export const isClosed = (
  statusType: string | null | undefined
): statusType is ClosedStatusType =>
  (CLOSED_STATES as readonly string[]).includes(statusType ?? '');

export type Issue = {
  id: string;
  title: string;
  priority: { value: number };
  status: string;
  statusType: StatusType;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  url: string;
  completedAt: string | null;
  canceledAt: string | null;
  /** The agent has commented `**Agent: PR ready**`: a merged agent ticket, even once its `agent:*` label is gone */
  prReady: boolean;
};

export type IssueDetail = {
  description: string;
  relations: { blockedBy: { id: string }[] };
  /** `updatedAt` moves when Linear's GitHub integration syncs the PR, independent of `github-webhook` */
  attachments: { url: string; updatedAt: string }[];
};

export type Comment = { body: string; createdAt: string };

export type Viewer = { id: string; name: string };

/** WHATWG fetch signature; the app passes the Tauri HTTP plugin's. */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export type LinearOptions = {
  key: string;
  fetch: Fetch;
  /** Clock for the idea and closed windows. */
  now?: () => Date;
};

const ISSUE_FIELDS = `
  identifier
  title
  priority
  url
  createdAt
  updatedAt
  completedAt
  canceledAt
  state { name type }
  labels(first: 20) { nodes { name } }
  prReady: comments(first: 1, filter: { body: { startsWith: "**Agent: PR ready**" } }) { nodes { id } }
`;

// Linear prices a query by its connections and assumes 50 nodes for any without
// `first`, so unbounded nested ones multiply with the page size and get the
// request rejected over the 10,000 point limit. Every nested connection is capped.
const ISSUES_QUERY = `
  query Issues($filter: IssueFilter, $first: Int, $after: String, $includeArchived: Boolean) {
    issues(filter: $filter, first: $first, after: $after, includeArchived: $includeArchived) {
      nodes { ${ISSUE_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const ISSUE_QUERY = `
  query Issue($id: String!) {
    issue(id: $id) {
      description
      inverseRelations(first: 50) { nodes { type issue { identifier } } }
      attachments(first: 20) { nodes { url updatedAt } }
    }
  }
`;

const SUMMARY_QUERY = `
  query IssueSummary($id: String!) {
    issue(id: $id) { ${ISSUE_FIELDS} archivedAt trashed }
  }
`;

const COMMENTS_QUERY = `
  query Comments($id: String!) {
    issue(id: $id) {
      comments(last: 100) { nodes { body createdAt } }
    }
  }
`;

const VIEWER_QUERY = `query Viewer { viewer { id name } }`;

const LABEL_QUERY = `
  query IssueLabel($name: String!) {
    issueLabels(filter: { name: { eq: $name } }, first: 50) {
      nodes { id name team { name } }
    }
  }
`;

const ISSUE_ID_QUERY = `query IssueId($id: String!) { issue(id: $id) { id } }`;

const ADD_LABEL_MUTATION = `
  mutation AddLabel($id: String!, $labelId: String!) {
    issueUpdate(id: $id, input: { addedLabelIds: [$labelId] }) { success }
  }
`;

const toIssue = (node: z.infer<typeof issueNodeSchema>): Issue => ({
  id: node.identifier,
  title: node.title,
  priority: { value: node.priority },
  status: node.state.name,
  statusType: node.state.type,
  labels: node.labels.nodes.map((l) => l.name),
  createdAt: node.createdAt,
  updatedAt: node.updatedAt,
  url: node.url,
  completedAt: node.completedAt ?? null,
  canceledAt: node.canceledAt ?? null,
  prReady: (node.prReady?.nodes.length ?? 0) > 0
});

const byCreatedAt = (a: Comment, b: Comment) =>
  a.createdAt.localeCompare(b.createdAt);

export const createLinear = ({
  key,
  fetch,
  now = () => new Date()
}: LinearOptions) => {
  const request = async <T extends z.ZodTypeAny>(
    query: string,
    variables: Record<string, unknown>,
    schema: T
  ): Promise<z.infer<T>> => {
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables })
      });
    } catch (e) {
      throw new LinearError(
        'network',
        e instanceof Error ? e.message : 'The request failed'
      );
    }

    if (res.status === 401) {
      throw new LinearError('unauthorized', 'Linear rejected the API key');
    }
    if (res.status === 429) {
      throw rateLimited(
        res.headers,
        now().getTime(),
        'Linear rate limit reached'
      );
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new LinearError(
        'bad_response',
        `Linear answered ${res.status} without JSON`
      );
    }

    const envelope = envelopeSchema.safeParse(json);
    if (!envelope.success) {
      throw new LinearError('bad_response', 'Unexpected response from Linear');
    }

    const { errors, data } = envelope.data;
    if (errors && errors.length > 0) {
      const codes = errors.map((e) => e.extensions?.code);
      const message = errors.map((e) => e.message).join('; ');
      if (codes.includes('AUTHENTICATION_ERROR')) {
        throw new LinearError('unauthorized', message);
      }
      if (codes.includes('RATELIMITED')) {
        throw rateLimited(res.headers, now().getTime(), message);
      }
      // A read-only key on a write: "Invalid scope: `write` or `issues:create` required"
      if (errors.some((e) => /invalid scope/i.test(e.message))) {
        throw new LinearError('forbidden', message);
      }
      throw new LinearError('tool_error', message);
    }

    if (!res.ok) {
      throw new LinearError('bad_response', `Linear answered ${res.status}`);
    }

    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new LinearError('bad_response', 'Unexpected response from Linear');
    }
    return parsed.data;
  };

  const fetchIssues = async (
    filter: Record<string, unknown>,
    includeArchived?: boolean
  ) => {
    const issues: Issue[] = [];
    let after: string | null = null;
    for (;;) {
      const page: z.infer<typeof issuePageSchema> = await request(
        ISSUES_QUERY,
        { filter, first: 100, after, includeArchived },
        issuePageSchema
      );
      issues.push(...page.issues.nodes.map(toIssue));
      const { hasNextPage, endCursor } = page.issues.pageInfo;
      if (!hasNextPage || endCursor === null) return issues;
      after = endCursor;
    }
  };

  const labelIds = new Map<string, string>();
  const labelId = async (name: string): Promise<string> => {
    const cached = labelIds.get(name);
    if (cached) return cached;
    const { issueLabels } = await request(
      LABEL_QUERY,
      { name },
      labelLookupSchema
    );
    // The team's label or the workspace's; another team's of the same name is not ours
    const matches = issueLabels.nodes.filter(
      (l) => l.team === null || l.team.name === TEAM
    );
    if (matches.length === 0) {
      throw new LinearError('tool_error', `No label ${name}`);
    }
    if (matches.length > 1) {
      throw new LinearError(
        'tool_error',
        `${matches.length} labels named ${name}`
      );
    }
    labelIds.set(name, matches[0].id);
    return matches[0].id;
  };

  const teamFilter = { team: { name: { eq: TEAM } } };
  const since = (days: number) =>
    new Date(now().getTime() - days * DAY_MS).toISOString();

  return {
    /** Open issues of the team, grouped by state type. */
    async listOpen(): Promise<Record<OpenStatusType, Issue[]>> {
      const issues = await fetchIssues({
        ...teamFilter,
        state: { type: { in: [...OPEN_STATES] } }
      });
      const buckets: Record<OpenStatusType, Issue[]> = {
        triage: [],
        backlog: [],
        unstarted: [],
        started: []
      };
      for (const issue of issues) {
        const type = issue.statusType;
        if (!isClosed(type)) {
          buckets[type].push(issue);
        }
      }
      return buckets;
    },

    /** Ideas touched within the idea window, in any state. */
    listIdeas(): Promise<Issue[]> {
      return fetchIssues({
        ...teamFilter,
        labels: { name: { eq: IDEA_LABEL } },
        updatedAt: { gt: since(IDEA_WINDOW_DAYS) }
      });
    },

    /** Issues closed, done or not, within the closed window. */
    listClosed(): Promise<Issue[]> {
      return fetchIssues({
        ...teamFilter,
        state: { type: { in: [...CLOSED_STATES] } },
        updatedAt: { gt: since(CLOSED_WINDOW_DAYS) }
      });
    },

    /** Issues completed within `windows` Done windows, for the Tickets page's Done list. */
    listDone(windows: number): Promise<Issue[]> {
      return fetchIssues({
        ...teamFilter,
        state: { type: { eq: 'completed' } },
        completedAt: { gt: since(windows * DONE_WINDOW_DAYS) }
      });
    },

    /** `sentry` tickets Done or Canceled within the Sentry window, archived ones too: the trail of an issue that came back. */
    listClosedSentry(): Promise<Issue[]> {
      return fetchIssues(
        {
          ...teamFilter,
          labels: { name: { eq: SENTRY_LABEL } },
          state: { type: { in: ['completed', 'canceled'] } },
          or: [
            { completedAt: { gt: since(SENTRY_WINDOW_DAYS) } },
            { canceledAt: { gt: since(SENTRY_WINDOW_DAYS) } }
          ]
        },
        true
      );
    },

    /** One issue by UUID or identifier; null when Linear has no such issue. */
    async getIssueSummary(id: string): Promise<Issue | null> {
      try {
        const { issue } = await request(
          SUMMARY_QUERY,
          { id },
          issueSummarySchema
        );
        // Linear still returns an archived or trashed issue, which no list shows
        return issue && !issue.archivedAt && !issue.trashed
          ? toIssue(issue)
          : null;
      } catch (e) {
        if (
          e instanceof LinearError &&
          e.code === 'tool_error' &&
          /not found/i.test(e.message)
        )
          return null;
        throw e;
      }
    },

    async getIssue(identifier: string): Promise<IssueDetail> {
      const { issue } = await request(
        ISSUE_QUERY,
        { id: identifier },
        issueDetailSchema
      );
      return {
        description: issue.description ?? '',
        relations: {
          blockedBy: issue.inverseRelations.nodes
            .filter((r) => r.type === 'blocks')
            .map((r) => ({ id: r.issue.identifier }))
        },
        attachments: issue.attachments.nodes.map((a) => ({
          url: a.url,
          updatedAt: a.updatedAt
        }))
      };
    },

    /** The newest 100 comments, oldest first. */
    async listComments(identifier: string): Promise<{ comments: Comment[] }> {
      const { issue } = await request(
        COMMENTS_QUERY,
        { id: identifier },
        commentsSchema
      );
      return { comments: issue.comments.nodes.slice().sort(byCreatedAt) };
    },

    /** Adds a label by name to an issue; the desk's only Linear write. */
    async addLabel(identifier: string, name: string): Promise<void> {
      const label = await labelId(name);
      const { issue } = await request(
        ISSUE_ID_QUERY,
        { id: identifier },
        issueIdSchema
      );
      const { issueUpdate } = await request(
        ADD_LABEL_MUTATION,
        { id: issue.id, labelId: label },
        issueUpdateSchema
      );
      if (!issueUpdate.success) {
        throw new LinearError(
          'tool_error',
          `Linear did not label ${identifier}`
        );
      }
    },

    async viewer(): Promise<Viewer> {
      const { viewer } = await request(VIEWER_QUERY, {}, viewerSchema);
      return { id: viewer.id, name: viewer.name };
    }
  };
};

export type Linear = ReturnType<typeof createLinear>;
