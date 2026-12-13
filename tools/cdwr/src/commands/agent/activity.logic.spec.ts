import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  AGENT_USER_ID,
  type HistoryNode,
  type IssueNode,
  type RunRow,
  activityRows,
  actorOf,
  areaHistoryEvents,
  collectEvents,
  commentEvents,
  historyEvents,
  plural,
  runEvents
} from './activity.logic';
import { localMinute } from './usage.logic';

const issue = (over: Partial<IssueNode> = {}): IssueNode => ({
  identifier: 'COD-1',
  ...over
});

const history = (nodes: Partial<HistoryNode>[]): IssueNode =>
  issue({
    history: {
      nodes: nodes.map((n) => ({ createdAt: '2026-10-10T10:00:00.000Z', ...n }))
    }
  });

const changes = (node: Partial<HistoryNode>): string[] =>
  historyEvents(history([node])).map((e) => e.change);

describe('historyEvents', () => {
  it.each([
    [
      'status with from',
      { fromState: { name: 'Todo' }, toState: { name: 'In Progress' } },
      'status Todo → In Progress'
    ],
    ['status without from', { toState: { name: 'Done' } }, 'status → Done'],
    [
      'labels, added first',
      {
        removedLabels: [{ name: 'agent:ready' }],
        addedLabels: [{ name: 'agent:review' }, { name: 'x' }]
      },
      '+agent:review +x −agent:ready'
    ],
    ['description edited', { updatedDescription: true }, 'description edited'],
    [
      'combined',
      {
        fromState: { name: 'Todo' },
        toState: { name: 'Done' },
        addedLabels: [{ name: 'a' }],
        updatedDescription: true
      },
      'status Todo → Done, +a, description edited'
    ]
  ])('%s', (_name, node, expected) => {
    expect(changes(node)).toEqual([expected]);
  });

  it.each([
    ['nothing at all', {}],
    ['description not edited', { updatedDescription: false }],
    ['empty label lists', { addedLabels: [], removedLabels: [] }],
    ['only a from state', { fromState: { name: 'Todo' } }]
  ])('skips a node with %s', (_name, node) => {
    expect(changes(node)).toEqual([]);
  });

  it('carries ticket, time and actor', () => {
    const [event] = historyEvents(
      history([{ toState: { name: 'Done' }, actor: { name: 'Håkan' } }])
    );
    expect(event).toEqual({
      id: 'history:COD-1:2026-10-10T10:00:00.000Z',
      at: new Date('2026-10-10T10:00:00.000Z'),
      ticket: 'COD-1',
      actor: 'Håkan',
      change: 'status → Done'
    });
  });

  it('copes with missing history', () => {
    expect(historyEvents(issue())).toEqual([]);
    expect(historyEvents(issue({ history: { nodes: null } }))).toEqual([]);
  });
});

describe('commentEvents', () => {
  const comment = (body: string | null) =>
    commentEvents(
      issue({
        comments: {
          nodes: [{ createdAt: '2026-10-10T10:00:00.000Z', body }]
        }
      })
    ).map((e) => e.change);

  it.each([
    ['one line', 'Looks good', 'comment: Looks good'],
    [
      'first non-empty line, trimmed',
      '\n  \n  Hello  \nsecond',
      'comment: Hello'
    ],
    ['exactly 80 chars', 'a'.repeat(80), `comment: ${'a'.repeat(80)}`],
    ['over 80 chars', 'a'.repeat(81), `comment: ${'a'.repeat(80)}…`],
    ['no body', null, 'comment: '],
    [
      'a gate tag survives the cut',
      `**Agent needs input** \`gate:attended\`: ${'a'.repeat(80)}\n\n1. yes`,
      `comment: **Agent needs input** \`gate:attended\`: ${'a'.repeat(41)}…`
    ]
  ])('%s', (_name, body, expected) => {
    expect(comment(body)).toEqual([expected]);
  });
});

describe('actorOf', () => {
  const app = { id: AGENT_USER_ID, name: 'CDWR Agent', app: true };

  it('keeps the app user id in step with guard.jq', () => {
    const jq = readFileSync(
      fileURLToPath(new URL('../../../agent-queue/guard.jq', import.meta.url)),
      'utf8'
    );
    expect(jq).toContain(`def agent_user_id: "${AGENT_USER_ID}";`);
  });

  it('reads a person who writes the Agent marker as that person', () => {
    const node = {
      createdAt: '2026-10-10T10:00:00.000Z',
      body: '**Agent plan**',
      user: { name: 'Håkan' }
    };
    expect(actorOf(node)).toBe('Håkan');
  });

  it.each([
    [
      'bot name',
      { botActor: { name: 'Bot', type: 'api' }, user: { name: 'H' } },
      'Bot'
    ],
    [
      'bot type only',
      { botActor: { type: 'api' }, user: { name: 'H' } },
      'api'
    ],
    ['empty bot falls through', { botActor: {}, user: { name: 'H' } }, 'H'],
    ['user', { user: { name: 'Håkan' } }, 'Håkan'],
    ['actor', { actor: { name: 'Håkan' } }, 'Håkan'],
    ['unknown', { user: null, botActor: null }, 'unknown'],
    ['app user', { user: app }, 'agent'],
    ['app actor', { actor: app }, 'agent'],
    [
      'another app user',
      { user: { id: 'other', name: 'Some integration', app: true } },
      'Some integration'
    ],
    [
      'a person who is not an app',
      { user: { id: 'p', name: 'Håkan', app: false } },
      'Håkan'
    ]
  ])('%s', (_name, args, expected) => {
    expect(actorOf(args)).toBe(expected);
  });
});

describe('runEvents', () => {
  const row = (over: Partial<RunRow> = {}): RunRow => ({
    when: '2026-10-10 08:05',
    outcome: 'planned',
    ticket: 'COD-2',
    detail: '',
    ...over
  });

  it('reads when as local time', () => {
    const [event] = runEvents([row()], 'mac');
    expect(localMinute(event.at)).toBe('2026-10-10 08:05');
    expect(event.at).toEqual(new Date(2026, 9, 10, 8, 5));
  });

  it.each([
    [row(), 'COD-2', 'run: planned'],
    [row({ detail: 'two steps' }), 'COD-2', 'run: planned — two steps'],
    [row({ ticket: '' }), '—', 'run: planned']
  ])('%j', (r, ticket, change) => {
    expect(runEvents([r], 'mac')).toMatchObject([
      { actor: 'scheduler', ticket, change }
    ]);
  });

  it('keeps the same run on two hosts apart', () => {
    const [a] = runEvents([row()], 'mac');
    const [b] = runEvents([row()], 'linux');
    expect(a?.id).not.toBe(b?.id);
    expect(b?.host).toBe('linux');
  });

  it('skips rows with an invalid date', () => {
    expect(
      runEvents([row({ when: 'soon' }), row({ when: '' })], 'mac')
    ).toEqual([]);
  });
});

describe('collectEvents', () => {
  const now = new Date(2026, 9, 10, 12, 0);
  const at = (day: number, hour = 12) =>
    new Date(2026, 9, day, hour, 0).toISOString();
  const response = {
    data: {
      issues: {
        nodes: [
          issue({
            labels: { nodes: [{ name: 'agent:working' }] },
            history: {
              nodes: [
                { createdAt: at(9), toState: { name: 'A' } },
                { createdAt: at(1), toState: { name: 'Old' } }
              ]
            },
            comments: { nodes: [{ createdAt: at(10, 8), body: 'hi' }] }
          })
        ]
      }
    }
  };
  const rows: RunRow[] = [
    { when: '2026-10-09 12:00', outcome: 'idle', ticket: '', detail: '' }
  ];

  it('keeps the window, newest first, ties in input order', () => {
    const { events, dropped } = collectEvents(response, rows, {
      now,
      windowDays: 7,
      limit: 10,
      host: 'mac'
    });
    expect(events.map((e) => e.change)).toEqual([
      'comment: hi',
      'status → A',
      'run: idle'
    ]);
    expect(dropped).toBe(0);
  });

  it('includes an event exactly at the window edge', () => {
    const edge = {
      when: '2026-10-03 12:00',
      outcome: 'x',
      ticket: '',
      detail: ''
    };
    const { events } = collectEvents({}, [edge], {
      now,
      windowDays: 7,
      limit: 10,
      host: 'mac'
    });
    expect(events).toHaveLength(1);
  });

  it('caps at the limit and counts what it cut', () => {
    const { events, dropped } = collectEvents(response, rows, {
      now,
      windowDays: 7,
      limit: 2,
      host: 'mac'
    });
    expect(events.map((e) => e.change)).toEqual(['comment: hi', 'status → A']);
    expect(dropped).toBe(1);
  });

  it('keeps a ticket whose last agent: label was removed, and drops one that never had any', () => {
    const left = issue({
      identifier: 'COD-2',
      labels: { nodes: [] },
      history: {
        nodes: [
          {
            createdAt: at(9),
            removedLabels: [{ name: 'agent:needs-input' }]
          }
        ]
      },
      comments: { nodes: [{ createdAt: at(9), body: 'x' }] }
    });
    const unrelated = issue({
      identifier: 'COD-3',
      labels: { nodes: [{ name: 'bug' }] },
      history: {
        nodes: [{ createdAt: at(9), addedLabels: [{ name: 'bug' }] }]
      },
      comments: { nodes: [{ createdAt: at(9), body: 'y' }] }
    });
    const { events } = collectEvents(
      { data: { issues: { nodes: [left, unrelated] } } },
      [],
      { now, windowDays: 7, limit: 10, host: 'mac' }
    );
    expect(events.map((e) => [e.ticket, e.change])).toEqual([
      ['COD-2', '−agent:needs-input'],
      ['COD-2', 'comment: x']
    ]);
  });

  it('copes with an empty or null response', () => {
    const opts = { now, windowDays: 7, limit: 5, host: 'mac' };
    expect(collectEvents({}, [], opts)).toEqual({ events: [], dropped: 0 });
    expect(collectEvents({ data: { issues: null } }, [], opts).events).toEqual(
      []
    );
  });
});

describe('plural', () => {
  it.each([
    [0, 'event', '0 events'],
    [1, 'event', '1 event'],
    [1, 'day', '1 day'],
    [7, 'day', '7 days']
  ])('plural(%i, %s) is %s', (n, noun, expected) => {
    expect(plural(n, noun)).toBe(expected);
  });
});

describe('activityRows', () => {
  const at = new Date('2026-10-10T10:00:00.000Z');
  const ev = (id: string, over = {}) => ({
    id,
    at,
    ticket: 'COD-1',
    actor: 'agent',
    change: 'a',
    ...over
  });

  it('maps actors to the three kinds and the scheduler dash to no ticket', () => {
    expect(
      activityRows([
        ev('1'),
        ev('2', {
          ticket: '—',
          actor: 'scheduler',
          change: 'b',
          host: 'mac'
        }),
        ev('3', { ticket: 'COD-2', actor: 'Håkan', change: 'c' }),
        ev('4', { ticket: 'COD-3', actor: 'Linear', change: 'd' })
      ])
    ).toEqual([
      {
        event_id: '1',
        at: at.toISOString(),
        ticket: 'COD-1',
        actor: 'agent',
        change: 'a',
        host: null
      },
      {
        event_id: '2',
        at: at.toISOString(),
        ticket: null,
        actor: 'scheduler',
        change: 'b',
        host: 'mac'
      },
      {
        event_id: '3',
        at: at.toISOString(),
        ticket: 'COD-2',
        actor: 'human',
        change: 'c',
        host: null
      },
      {
        event_id: '4',
        at: at.toISOString(),
        ticket: 'COD-3',
        actor: 'human',
        change: 'd',
        host: null
      }
    ]);
  });

  it('keeps one row per id, the last seen', () => {
    const rows = activityRows([ev('1'), ev('1', { change: 'b' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.change).toBe('b');
  });
});

describe('event ids', () => {
  it('keys history and comments on Linear ids, which an edit keeps', () => {
    const node = { createdAt: '2026-10-10T10:00:00.000Z' };
    const withBody = (id: string, body: string): IssueNode =>
      issue({
        labels: { nodes: [{ name: 'agent:working' }] },
        history: { nodes: [{ ...node, id: 'h1', updatedDescription: true }] },
        comments: { nodes: [{ ...node, id, body }] }
      });
    const before = collectEvents(
      { data: { issues: { nodes: [withBody('c1', 'old')] } } },
      [],
      {
        now: new Date('2026-10-11T00:00:00Z'),
        windowDays: 7,
        limit: 50,
        host: 'mac'
      }
    );
    const after = collectEvents(
      { data: { issues: { nodes: [withBody('c1', 'new')] } } },
      [],
      {
        now: new Date('2026-10-11T00:00:00Z'),
        windowDays: 7,
        limit: 50,
        host: 'mac'
      }
    );
    const ids = (r: typeof before) => r.events.map((e) => e.id).sort();
    expect(ids(before)).toEqual(['comment:c1', 'history:h1']);
    expect(ids(after)).toEqual(ids(before));
    expect(before.events.map((e) => e.change)).not.toEqual(
      after.events.map((e) => e.change)
    );
  });

  it('derives a deterministic id without one, and for scheduler runs', () => {
    const [h] = historyEvents(history([{ updatedDescription: true }]));
    expect(h?.id).toBe('history:COD-1:2026-10-10T10:00:00.000Z');
    const [c] = commentEvents(
      issue({
        comments: {
          nodes: [{ createdAt: '2026-10-10T10:00:00.000Z', body: 'x' }]
        }
      })
    );
    expect(c?.id).toBe('comment:COD-1:2026-10-10T10:00:00.000Z');
    const row: RunRow = {
      when: '2026-10-10 10:00',
      outcome: 'planned',
      ticket: 'COD-1',
      detail: 'd'
    };
    expect(runEvents([row], 'mac')[0]?.id).toBe(runEvents([row], 'mac')[0]?.id);
    expect(runEvents([row], 'mac')[0]?.id).toMatch(
      /^run:mac:.*:COD-1:run: planned — d$/
    );
  });
});

describe('areaHistoryEvents', () => {
  const NOW = Date.parse('2026-10-12T10:00:00.000Z');
  const labelled = { addedLabels: [{ name: 'agent:ready' }] };
  const person = { id: 'u1', name: 'Håkan' };
  const events = (
    nodes: Partial<HistoryNode>[],
    map: Parameters<typeof areaHistoryEvents>[1] = {}
  ) =>
    areaHistoryEvents(
      {
        data: {
          issues: {
            nodes: [
              history(
                nodes.map((n, i) => ({ id: `h${i}`, ...n })) // ids are per node
              )
            ]
          }
        }
      },
      map,
      NOW
    );
  const reopen = {
    fromState: { name: 'Done', type: 'completed' },
    toState: { name: 'Todo', type: 'unstarted' },
    actor: person
  };
  const cancel = {
    toState: { name: 'Canceled', type: 'canceled' },
    actor: person
  };

  it('counts a reopen', () => {
    expect(events([labelled, reopen])).toEqual([
      {
        event_id: 'reopen:h1',
        kind: 'reopen',
        at: '2026-10-10T10:00:00.000Z',
        ticket: 'COD-1',
        pr: null,
        areas: ['other'],
        detail: { history: 'h1' }
      }
    ]);
  });

  it('does not count completed to completed', () => {
    expect(
      events([
        labelled,
        {
          fromState: { name: 'Done', type: 'completed' },
          toState: { name: 'Shipped', type: 'completed' }
        }
      ])
    ).toEqual([]);
  });

  it('does not count Done to Canceled as a reopen', () => {
    const toCanceled = {
      fromState: { name: 'Done', type: 'completed' },
      toState: { name: 'Canceled', type: 'canceled' }
    };
    expect(
      events([labelled, { ...toCanceled, actor: person }]).map((e) => e.kind)
    ).toEqual(['cancel']);
    expect(
      events([
        labelled,
        {
          ...toCanceled,
          toState: { name: 'Duplicate', type: 'canceled' },
          actor: person
        }
      ])
    ).toEqual([]);
  });

  it.each([
    ['the agent app user', { actor: { id: AGENT_USER_ID, name: 'Agent' } }],
    ['a bot', { actor: null, botActor: { name: 'GitHub', type: 'github' } }]
  ])('does not count a reopen by %s', (_name, who) => {
    expect(events([labelled, { ...reopen, ...who }])).toEqual([]);
  });

  it('counts an agent: label on the ticket now or a merged agent PR', () => {
    const nodes = [{ addedLabels: [{ name: 'bug' }] }, reopen];
    const now = (map: Parameters<typeof areaHistoryEvents>[1]) =>
      areaHistoryEvents(
        {
          data: {
            issues: {
              nodes: [
                {
                  ...history(nodes.map((n, i) => ({ id: `h${i}`, ...n }))),
                  labels: { nodes: [{ name: 'agent:planned' }] }
                }
              ]
            }
          }
        },
        map,
        NOW
      );
    expect(now({})).toHaveLength(1);
    expect(events(nodes, { 'COD-1': { pr: 3, areas: ['cms'] } })).toHaveLength(
      1
    );
  });

  it('counts only the last 7 days', () => {
    const old = { ...reopen, createdAt: '2026-10-04T10:00:00.000Z' };
    expect(events([labelled, old])).toEqual([]);
    const edge = { ...reopen, createdAt: '2026-10-05T10:00:00.000Z' };
    expect(events([labelled, edge])).toHaveLength(1);
  });

  it('counts a cancel by a person', () => {
    expect(events([labelled, cancel]).map((e) => e.kind)).toEqual(['cancel']);
  });

  it.each([
    ['the agent app user', { actor: { id: AGENT_USER_ID, name: 'Agent' } }],
    ['another app', { actor: { id: 'a1', name: 'Bot', app: true } }],
    ['a bot', { actor: null, botActor: { name: 'GitHub', type: 'github' } }]
  ])('does not count a cancel by %s', (_name, who) => {
    expect(events([labelled, { ...cancel, ...who }])).toEqual([]);
  });

  it('does not count Duplicate', () => {
    expect(
      events([
        labelled,
        { ...cancel, toState: { name: 'Duplicate', type: 'canceled' } }
      ])
    ).toEqual([]);
  });

  it('skips a ticket that never had an agent: label', () => {
    expect(events([{ addedLabels: [{ name: 'bug' }] }, reopen])).toEqual([]);
  });

  it('takes pr and areas from the map, else other', () => {
    const [known] = events([labelled, reopen], {
      'COD-1': { pr: 42, areas: ['cms', 'queue'], at: '2026-10-01T00:00:00Z' }
    });
    expect(known).toMatchObject({ pr: 42, areas: ['cms', 'queue'] });
    const [empty] = events([labelled, reopen], {
      'COD-1': { pr: 42, areas: [] }
    });
    expect(empty).toMatchObject({ pr: 42, areas: ['other'] });
  });
});
