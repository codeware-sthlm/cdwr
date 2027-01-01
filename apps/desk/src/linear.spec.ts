import { describe, expect, it, vi } from 'vitest';

import {
  LinearError,
  type LinearErrorCode,
  createLinear,
  linearMessage
} from './linear';

const NOW = new Date('2026-10-28T12:00:00.000Z');

const node = (over: Record<string, unknown> = {}) => ({
  identifier: 'COD-1',
  title: 'First',
  priority: 2,
  url: 'https://linear.app/codeware/issue/COD-1',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  state: { name: 'Todo', type: 'unstarted' },
  labels: { nodes: [{ name: 'agent:ready' }, { name: 'Bug' }] },
  ...over
});

const page = (
  nodes: unknown[],
  pageInfo = { hasNextPage: false, endCursor: null as string | null }
) => ({ data: { issues: { nodes, pageInfo } } });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

type Sent = {
  url: string;
  init: RequestInit;
  body: { query: string; variables: Record<string, unknown> };
};

const setup = (...responses: (Response | Error)[]) => {
  const queue = [...responses];
  const sent: Sent[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, init, body: JSON.parse(String(init.body)) });
    const next = queue.shift();
    if (next === undefined) throw new Error('no response queued');
    if (next instanceof Error) throw next;
    return next;
  });
  const linear = createLinear({ key: 'lin_api_x', fetch, now: () => NOW });
  return { linear, sent, fetch };
};

describe('request', () => {
  it('posts to the GraphQL endpoint with the key as is', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listOpen();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.linear.app/graphql');
    expect(sent[0].init.method).toBe('POST');
    expect(sent[0].init.headers).toEqual({
      Authorization: 'lin_api_x',
      'Content-Type': 'application/json'
    });
  });

  it('listOpen filters on team and the four open state types', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listOpen();
    expect(sent[0].body.variables).toEqual({
      filter: {
        team: { name: { eq: 'Codeware' } },
        state: { type: { in: ['triage', 'backlog', 'unstarted', 'started'] } }
      },
      first: 100,
      after: null
    });
  });

  it('listIdeas filters on the label and a 60 day updatedAt window', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listIdeas();
    expect(sent[0].body.variables.filter).toEqual({
      team: { name: { eq: 'Codeware' } },
      labels: { name: { eq: 'agent-idea' } },
      updatedAt: { gt: '2026-08-29T12:00:00.000Z' }
    });
  });

  it('listClosed filters on every closed state type and a 30 day updatedAt window', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listClosed();
    expect(sent[0].body.variables.filter).toEqual({
      team: { name: { eq: 'Codeware' } },
      state: { type: { in: ['completed', 'canceled', 'duplicate'] } },
      updatedAt: { gt: '2026-09-28T12:00:00.000Z' }
    });
  });

  it('listDone filters on completed and a completedAt window of 90 days per window', async () => {
    const { linear, sent } = setup(json(page([])), json(page([])));
    await linear.listDone(1);
    await linear.listDone(2);
    expect(sent[0].body.variables).toEqual({
      filter: {
        team: { name: { eq: 'Codeware' } },
        state: { type: { eq: 'completed' } },
        completedAt: { gt: '2026-07-30T12:00:00.000Z' }
      },
      first: 100,
      after: null
    });
    expect(sent[1].body.variables.filter).toMatchObject({
      completedAt: { gt: '2026-05-01T12:00:00.000Z' }
    });
  });

  it('listClosedSentry filters on the label, Done or Canceled and a 180 day closure window, archived included', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listClosedSentry();
    expect(sent[0].body.variables).toEqual({
      filter: {
        team: { name: { eq: 'Codeware' } },
        labels: { name: { eq: 'sentry' } },
        state: { type: { in: ['completed', 'canceled'] } },
        or: [
          { completedAt: { gt: '2026-05-01T12:00:00.000Z' } },
          { canceledAt: { gt: '2026-05-01T12:00:00.000Z' } }
        ]
      },
      first: 100,
      after: null,
      includeArchived: true
    });
  });

  it('listClosedSentry keeps the state and when the ticket closed', async () => {
    const { linear } = setup(
      json(
        page([
          node({
            identifier: 'COD-7',
            state: { name: 'Canceled', type: 'canceled' },
            canceledAt: '2026-12-01T09:00:00.000Z'
          })
        ])
      )
    );
    const [issue] = await linear.listClosedSentry();
    expect(issue).toMatchObject({
      id: 'COD-7',
      status: 'Canceled',
      statusType: 'canceled',
      canceledAt: '2026-12-01T09:00:00.000Z',
      completedAt: null
    });
  });

  it('only listClosedSentry asks for archived issues', async () => {
    const { linear, sent } = setup(json(page([])));
    await linear.listClosed();
    expect(sent[0].body.variables).not.toHaveProperty('includeArchived');
  });

  it('getIssue and listComments pass the identifier', async () => {
    const detail = {
      data: {
        issue: {
          description: null,
          inverseRelations: { nodes: [] },
          attachments: { nodes: [] }
        }
      }
    };
    const comments = { data: { issue: { comments: { nodes: [] } } } };
    const { linear, sent } = setup(json(detail), json(comments));
    await linear.getIssue('COD-7');
    await linear.listComments('COD-7');
    expect(sent.map((s) => s.body.variables)).toEqual([
      { id: 'COD-7' },
      { id: 'COD-7' }
    ]);
  });

  it('viewer returns id and name', async () => {
    const { linear } = setup(
      json({ data: { viewer: { id: 'u1', name: 'Håkan', email: 'x' } } })
    );
    expect(await linear.viewer()).toEqual({ id: 'u1', name: 'Håkan' });
  });
});

describe('pagination', () => {
  it('follows endCursor across two pages and merges the issues', async () => {
    const { linear, sent } = setup(
      json(
        page([node({ identifier: 'COD-1' })], {
          hasNextPage: true,
          endCursor: 'cur-1'
        })
      ),
      json(
        page([node({ identifier: 'COD-2' })], {
          hasNextPage: false,
          endCursor: 'cur-2'
        })
      )
    );
    const buckets = await linear.listOpen();
    expect(sent.map((s) => s.body.variables.after)).toEqual([null, 'cur-1']);
    expect(buckets.unstarted.map((i) => i.id)).toEqual(['COD-1', 'COD-2']);
  });
});

describe('issue mapping', () => {
  it('maps a node to the shape the page reads', async () => {
    const { linear } = setup(
      json(page([node({ completedAt: '2026-10-02T00:00:00.000Z' })]))
    );
    const { unstarted } = await linear.listOpen();
    expect(unstarted).toEqual([
      {
        id: 'COD-1',
        title: 'First',
        priority: { value: 2 },
        status: 'Todo',
        statusType: 'unstarted',
        labels: ['agent:ready', 'Bug'],
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        url: 'https://linear.app/codeware/issue/COD-1',
        completedAt: '2026-10-02T00:00:00.000Z',
        canceledAt: null,
        prReady: false
      }
    ]);
  });

  it.each([
    ['a PR-ready comment', { prReady: { nodes: [{ id: 'c1' }] } }, true],
    ['no PR-ready comment', { prReady: { nodes: [] } }, false],
    ['an absent alias', {}, false]
  ])('maps %s to prReady', async (_, over, expected) => {
    const { linear } = setup(json(page([node(over)])));
    const [issue] = await linear.listClosed();
    expect(issue.prReady).toBe(expected);
  });

  it.each([
    ['absent', {}],
    ['null', { completedAt: null, canceledAt: null }]
  ])('a %s completedAt and canceledAt become null', async (_, over) => {
    const { linear } = setup(json(page([node(over)])));
    const [issue] = await linear.listClosed();
    expect(issue.completedAt).toBeNull();
    expect(issue.canceledAt).toBeNull();
  });

  it('parses a Duplicate idea, and listOpen drops one', async () => {
    const duplicate = node({
      identifier: 'COD-5',
      state: { name: 'Duplicate', type: 'duplicate' }
    });
    const ideas = setup(json(page([duplicate])));
    const [idea] = await ideas.linear.listIdeas();
    expect(idea.statusType).toBe('duplicate');

    const open = setup(json(page([duplicate, node()])));
    const buckets = await open.linear.listOpen();
    expect(
      Object.values(buckets)
        .flat()
        .map((i) => i.id)
    ).toEqual(['COD-1']);
  });

  it('groups by statusType with every bucket present', async () => {
    const at = (identifier: string, type: string) =>
      node({ identifier, state: { name: type, type } });
    const { linear } = setup(
      json(
        page([
          at('COD-1', 'started'),
          at('COD-2', 'triage'),
          at('COD-3', 'started')
        ])
      )
    );
    const buckets = await linear.listOpen();
    expect(Object.keys(buckets).sort()).toEqual([
      'backlog',
      'started',
      'triage',
      'unstarted'
    ]);
    expect(buckets.started.map((i) => i.id)).toEqual(['COD-1', 'COD-3']);
    expect(buckets.triage.map((i) => i.id)).toEqual(['COD-2']);
    expect(buckets.backlog).toEqual([]);
  });
});

describe('getIssue', () => {
  it('takes blockedBy from inverse relations of type blocks only', async () => {
    const rel = (type: string, identifier: string) => ({
      type,
      issue: { identifier }
    });
    const { linear } = setup(
      json({
        data: {
          issue: {
            description: 'Body',
            inverseRelations: {
              nodes: [
                rel('blocks', 'COD-1'),
                rel('related', 'COD-2'),
                rel('duplicate', 'COD-3'),
                rel('blocks', 'COD-4')
              ]
            },
            attachments: {
              nodes: [
                {
                  url: 'https://github.com/o/r/pull/9',
                  updatedAt: '2026-11-02T10:00:00.000Z'
                }
              ]
            }
          }
        }
      })
    );
    expect(await linear.getIssue('COD-9')).toEqual({
      description: 'Body',
      relations: { blockedBy: [{ id: 'COD-1' }, { id: 'COD-4' }] },
      attachments: [
        {
          url: 'https://github.com/o/r/pull/9',
          updatedAt: '2026-11-02T10:00:00.000Z'
        }
      ]
    });
  });

  it('turns a null description into an empty string', async () => {
    const { linear } = setup(
      json({
        data: {
          issue: {
            description: null,
            inverseRelations: { nodes: [] },
            attachments: { nodes: [] }
          }
        }
      })
    );
    expect((await linear.getIssue('COD-9')).description).toBe('');
  });
});

describe('getIssueSummary', () => {
  it('queries by id and maps the node', async () => {
    const { linear, sent } = setup(json({ data: { issue: node() } }));
    const issue = await linear.getIssueSummary('uuid-1');
    expect(sent[0].body.variables).toEqual({ id: 'uuid-1' });
    expect(issue).toMatchObject({
      id: 'COD-1',
      statusType: 'unstarted',
      labels: ['agent:ready', 'Bug']
    });
  });

  it('returns null when the issue is null', async () => {
    const { linear } = setup(json({ data: { issue: null } }));
    expect(await linear.getIssueSummary('COD-9')).toBeNull();
  });

  it.each([
    ['archived', { archivedAt: '2026-10-28T12:00:00.000Z' }],
    ['trashed', { trashed: true }]
  ])('returns null for an %s issue', async (_name, extra) => {
    const { linear } = setup(
      json({ data: { issue: { ...node(), ...extra } } })
    );
    expect(await linear.getIssueSummary('uuid-1')).toBeNull();
  });

  it('returns null on an entity-not-found error', async () => {
    const { linear } = setup(
      json({
        errors: [
          {
            message: 'Entity not found: Issue',
            extensions: { code: 'INPUT_ERROR' }
          }
        ]
      })
    );
    expect(await linear.getIssueSummary('COD-9')).toBeNull();
  });

  it('throws other failures', async () => {
    const { linear } = setup(
      json({ errors: [{ message: 'boom', extensions: { code: 'X' } }] }),
      json({}, 401)
    );
    await expect(linear.getIssueSummary('COD-9')).rejects.toMatchObject({
      code: 'tool_error'
    });
    await expect(linear.getIssueSummary('COD-9')).rejects.toMatchObject({
      code: 'unauthorized'
    });
  });
});

describe('listComments', () => {
  it('orders by createdAt ascending', async () => {
    const { linear } = setup(
      json({
        data: {
          issue: {
            comments: {
              nodes: [
                { body: 'c', createdAt: '2026-10-03T00:00:00.000Z' },
                { body: 'a', createdAt: '2026-10-01T00:00:00.000Z' },
                { body: 'b', createdAt: '2026-10-02T00:00:00.000Z' }
              ]
            }
          }
        }
      })
    );
    const { comments } = await linear.listComments('COD-1');
    expect(comments.map((c) => c.body)).toEqual(['a', 'b', 'c']);
  });

  it('asks for the newest 100, so a long thread keeps its latest comments', async () => {
    const { linear, sent } = setup(
      json({ data: { issue: { comments: { nodes: [] } } } })
    );
    await linear.listComments('COD-1');
    expect(String(sent[0].body.query)).toContain('comments(last: 100)');
  });
});

describe('addLabel', () => {
  const label = (over: Record<string, unknown> = {}) => ({
    id: 'label-1',
    name: 'agent:ready',
    team: { name: 'Codeware' },
    ...over
  });
  const labels = (...nodes: unknown[]) =>
    json({ data: { issueLabels: { nodes } } });
  const issueId = () => json({ data: { issue: { id: 'uuid-1' } } });
  const updated = (success = true) =>
    json({ data: { issueUpdate: { success } } });

  it('adds the cached label id to the issue and looks it up once', async () => {
    const { linear, sent } = setup(
      labels(label(), label({ id: 'other', team: { name: 'Elsewhere' } })),
      issueId(),
      updated(),
      issueId(),
      updated()
    );
    await linear.addLabel('COD-1', 'agent:ready');
    await linear.addLabel('COD-2', 'agent:ready');
    expect(sent).toHaveLength(5);
    expect(sent[0].body.variables).toEqual({ name: 'agent:ready' });
    expect(sent[1].body.variables).toEqual({ id: 'COD-1' });
    expect(sent[2].body.variables).toEqual({
      id: 'uuid-1',
      labelId: 'label-1'
    });
    expect(sent[4].body.variables).toEqual({
      id: 'uuid-1',
      labelId: 'label-1'
    });
  });

  it('accepts a workspace label', async () => {
    const { linear, sent } = setup(
      labels(label({ team: null })),
      issueId(),
      updated()
    );
    await linear.addLabel('COD-1', 'agent:ready');
    expect(sent[2].body.variables).toMatchObject({ labelId: 'label-1' });
  });

  it('throws when no label matches', async () => {
    const { linear, sent } = setup(
      labels(label({ team: { name: 'Elsewhere' } }))
    );
    await expect(linear.addLabel('COD-1', 'agent:ready')).rejects.toMatchObject(
      { code: 'tool_error', message: 'No label agent:ready' }
    );
    expect(sent).toHaveLength(1);
  });

  it('throws when the name is ambiguous', async () => {
    const { linear } = setup(labels(label(), label({ id: 'label-2' })));
    await expect(linear.addLabel('COD-1', 'agent:ready')).rejects.toMatchObject(
      { code: 'tool_error', message: '2 labels named agent:ready' }
    );
  });

  it('throws when Linear reports no success', async () => {
    const { linear } = setup(labels(label()), issueId(), updated(false));
    await expect(linear.addLabel('COD-1', 'agent:ready')).rejects.toMatchObject(
      { code: 'tool_error' }
    );
  });

  it.each([
    ['HTTP 401', () => json({}, 401)],
    [
      'a GraphQL AUTHENTICATION_ERROR',
      () =>
        json({
          errors: [
            { message: 'x', extensions: { code: 'AUTHENTICATION_ERROR' } }
          ]
        })
    ]
  ])('%s throws unauthorized', async (_, respond) => {
    const { linear } = setup(respond());
    await expect(linear.addLabel('COD-1', 'agent:ready')).rejects.toMatchObject(
      { code: 'unauthorized' }
    );
  });

  it('throws forbidden when a read-only key writes', async () => {
    const { linear } = setup(
      labels(label()),
      issueId(),
      json({
        errors: [
          {
            message: 'Invalid scope: `write` or `issues:create` required',
            extensions: { code: 'FORBIDDEN' }
          }
        ]
      })
    );
    await expect(linear.addLabel('COD-1', 'agent:ready')).rejects.toMatchObject(
      { code: 'forbidden' }
    );
  });
});

describe('errors', () => {
  const gql = (code: string) =>
    json({ errors: [{ message: `boom ${code}`, extensions: { code } }] });

  const cases: [string, () => Response | Error, LinearErrorCode][] = [
    ['HTTP 401', () => json({}, 401), 'unauthorized'],
    [
      'GraphQL AUTHENTICATION_ERROR',
      () => gql('AUTHENTICATION_ERROR'),
      'unauthorized'
    ],
    ['HTTP 429', () => json({}, 429), 'rate_limited'],
    ['GraphQL RATELIMITED', () => gql('RATELIMITED'), 'rate_limited'],
    ['a rejected fetch', () => new TypeError('offline'), 'network'],
    [
      'a GraphQL invalid scope error',
      () => json({ errors: [{ message: 'Invalid scope: `write` required' }] }),
      'forbidden'
    ],
    ['other GraphQL errors', () => gql('INVALID_INPUT'), 'tool_error'],
    [
      'a GraphQL error without extensions',
      () => json({ errors: [{ message: 'x' }] }),
      'tool_error'
    ],
    [
      'data failing validation',
      () => json({ data: { issues: { nodes: 'no' } } }),
      'bad_response'
    ],
    ['missing data', () => json({}), 'bad_response'],
    [
      'a non-JSON body',
      () => new Response('<html>', { status: 502 }),
      'bad_response'
    ]
  ];

  it.each(cases)('%s throws %s', async (_, respond, code) => {
    const { linear } = setup(respond());
    const error = await linear.listOpen().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LinearError);
    expect(error).toMatchObject({ code });
    expect(error).toHaveProperty('message', expect.stringMatching(/\S/));
  });
});

describe('rate limit reset', () => {
  const limited = (headers: Record<string, string>, status = 429) =>
    new Response(
      status === 429
        ? '{}'
        : JSON.stringify({
            errors: [
              { message: 'slow down', extensions: { code: 'RATELIMITED' } }
            ]
          }),
      { status, headers: { 'Content-Type': 'application/json', ...headers } }
    );

  const reject = async (response: Response) => {
    const { linear } = setup(response);
    return (await linear.listOpen().catch((e: unknown) => e)) as LinearError;
  };

  it('reads Retry-After in seconds', async () => {
    const error = await reject(limited({ 'Retry-After': '30' }));
    expect(error).toMatchObject({
      code: 'rate_limited',
      resetAt: NOW.getTime() + 30_000
    });
  });

  it('reads Retry-After as an HTTP date', async () => {
    const at = new Date(NOW.getTime() + 120_000);
    const error = await reject(limited({ 'Retry-After': at.toUTCString() }));
    expect(error.resetAt).toBe(Math.floor(at.getTime() / 1000) * 1000);
  });

  it('takes the reset of the spent limit and names it', async () => {
    const reset = NOW.getTime() + 600_000;
    const error = await reject(
      limited(
        {
          'X-RateLimit-Requests-Remaining': '40',
          'X-RateLimit-Requests-Reset': String(NOW.getTime() + 60_000),
          'X-RateLimit-Complexity-Remaining': '0',
          'X-RateLimit-Complexity-Reset': String(reset)
        },
        200
      )
    );
    expect(error).toMatchObject({
      code: 'rate_limited',
      resetAt: reset,
      message: 'slow down (complexity)'
    });
  });

  it('keeps Retry-After for the reset and names the spent limit beside it', async () => {
    const error = await reject(
      limited({
        'Retry-After': '30',
        'X-RateLimit-Requests-Remaining': '0',
        'X-RateLimit-Requests-Reset': String(NOW.getTime() + 600_000)
      })
    );
    expect(error).toMatchObject({
      resetAt: NOW.getTime() + 30_000,
      message: expect.stringMatching(/\(requests\)$/)
    });
  });

  it('takes the earliest reset when both limits are spent', async () => {
    const error = await reject(
      limited({
        'X-RateLimit-Requests-Remaining': '0',
        'X-RateLimit-Requests-Reset': String(NOW.getTime() + 60_000),
        'X-RateLimit-Complexity-Remaining': '0',
        'X-RateLimit-Complexity-Reset': String(NOW.getTime() + 600_000)
      })
    );
    expect(error).toMatchObject({
      resetAt: NOW.getTime() + 60_000,
      message: 'Linear rate limit reached (requests)'
    });
  });

  it('has no reset without headers', async () => {
    const error = await reject(limited({}));
    expect(error).toMatchObject({ code: 'rate_limited', resetAt: null });
  });
});

describe('linearMessage', () => {
  it.each<[LinearErrorCode, string]>([
    ['unauthorized', 'Linear rejected this key.'],
    [
      'forbidden',
      'This Linear key is read-only; labelling needs a key with write scope.'
    ],
    ['network', "Can't reach Linear. Check the connection."],
    ['tool_error', 'raw']
  ])('%s reads %s', (code, expected) => {
    expect(linearMessage(new LinearError(code, 'raw'))).toBe(expected);
  });
});
