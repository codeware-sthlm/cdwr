import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

requireTools('jq');

// Runs `expr` against `input` through the real jq with the watch and guard modules included
const run = (expr: string, input: unknown = null): unknown => {
  const res = spawnSync(
    'jq',
    ['-c', '-L', DIR, `include "watch"; include "guard"; ${expr}`],
    { input: JSON.stringify(input), encoding: 'utf8' }
  );
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout);
};

const APP = { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true };
const PERSON = { id: 'c467d1e2-0000-4000-8000-000000000001', app: false };

const node = (id: string, over: Record<string, unknown> = {}) => ({
  identifier: id,
  title: `Ticket ${id}`,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  description: 'A report',
  state: { type: 'backlog' },
  labels: { nodes: [] },
  comments: { nodes: [] },
  inverseRelations: { nodes: [] },
  ...over
});
const labels = (...names: string[]) => ({
  nodes: names.map((name) => ({ name }))
});
const blocker = (id: string, type: string) => ({
  type: 'blocks',
  issue: { identifier: id, state: { type } }
});

// The agent tickets are the input; the wide read adds the rest
const notReady = (input: unknown[], wide: unknown[] = []) =>
  run(`not_ready(0; ${JSON.stringify(wide)})`, input) as Array<
    Record<string, unknown>
  >;

describe('not_ready', () => {
  it('lists open unlabelled tickets of this repo, Backlog and sentry included', () => {
    const rows = notReady(
      [node('COD-1', { labels: labels('agent:review') })],
      [
        node('COD-3', { labels: labels('sentry') }),
        node('COD-2', { state: { type: 'unstarted' } }),
        node('COD-4', { labels: labels('later') }),
        node('COD-5', { labels: labels('nx-plugins') }),
        node('COD-6', { state: { type: 'completed' } }),
        node('COD-7', { labels: labels('agent:ready') })
      ]
    );
    expect(rows.map((r) => r['ticket'])).toEqual(['COD-2', 'COD-3']);
    expect(rows[1]).toMatchObject({ sentry: true, why: null, asks: null });
    expect(rows[0]).toMatchObject({
      title: 'Ticket COD-2',
      parent: null,
      blockers: [],
      sentry: false
    });
  });

  it('marks a report that asks first as a question', () => {
    const [row] = notReady(
      [],
      [
        node('COD-2', {
          description: 'Do it\n\n**Ask me before implementing**\n\n## Plan\n'
        })
      ]
    );
    expect(row).toMatchObject({
      why: 'question',
      asks: '**Ask me before implementing**'
    });
  });

  it('marks the agent’s open question as the newest comment', () => {
    const asked = {
      body: '**Agent needs input** `gate:question`: which one?\n\n1. a',
      createdAt: '2026-12-01T09:00:00Z',
      user: APP
    };
    const [open] = notReady(
      [],
      [node('COD-2', { comments: { nodes: [asked] } })]
    );
    expect(open).toMatchObject({
      why: 'question',
      asks: '**Agent needs input** `gate:question`: which one?'
    });
    const answered = {
      body: 'the first',
      createdAt: '2026-12-01T09:30:00Z',
      user: PERSON
    };
    const [done] = notReady(
      [],
      [node('COD-2', { comments: { nodes: [answered, asked] } })]
    );
    expect(done).toMatchObject({ why: null, asks: null });
  });

  it('marks a ticket whose blockers all closed as unblocked, and lists open ones', () => {
    const rows = notReady(
      [],
      [
        node('COD-2', {
          inverseRelations: { nodes: [blocker('COD-9', 'completed')] }
        }),
        node('COD-3', {
          inverseRelations: {
            nodes: [blocker('COD-9', 'completed'), blocker('COD-8', 'started')]
          },
          parent: { identifier: 'COD-1', title: 'Parent' }
        })
      ]
    );
    expect(rows[0]).toMatchObject({ why: 'unblocked', blockers: [] });
    expect(rows[1]).toMatchObject({
      why: null,
      blockers: ['COD-8'],
      parent: { ticket: 'COD-1', title: 'Parent' }
    });
  });
});

const details = (n: unknown) =>
  run('card_details', n) as Record<string, unknown>;

describe('card_details', () => {
  it('keeps the report above the plan, null when empty', () => {
    const d = details(
      node('COD-2', {
        description: '  The report\n\nMore\n\n## Plan\n\n1. step',
        priority: 2,
        state: { type: 'started' },
        labels: labels('agent:ready', 'bug')
      })
    );
    expect(d).toMatchObject({
      state: 'started',
      priority: 2,
      labels: ['agent:ready', 'bug'],
      description: 'The report\n\nMore',
      comment: null,
      parent: null,
      children: [],
      blockers: [],
      updatedAt: '2026-12-01T10:00:00Z'
    });
    expect(details(node('COD-2', { description: null }))['description']).toBe(
      null
    );
    expect(
      details(node('COD-2', { description: '## Plan\nx' }))['description']
    ).toBe(null);
  });

  it('cuts a long description to 600 characters with an ellipsis', () => {
    const d = details(node('COD-2', { description: 'a'.repeat(700) }));
    expect(d['description']).toBe('a'.repeat(600) + '…');
    const exact = details(node('COD-2', { description: 'a'.repeat(600) }));
    expect(exact['description']).toBe('a'.repeat(600));
  });

  it('reads the newest comment: agent or person, three lines, cut', () => {
    const old = {
      body: 'old',
      createdAt: '2026-12-01T08:00:00Z',
      user: PERSON
    };
    const agent = {
      body: '**Agent: PR ready** one\n\ntwo\nthree\nfour',
      createdAt: '2026-12-01T09:00:00Z',
      user: APP
    };
    expect(
      details(node('COD-2', { comments: { nodes: [agent, old] } }))['comment']
    ).toEqual({
      by: 'agent',
      at: '2026-12-01T09:00:00Z',
      text: '**Agent: PR ready** one\ntwo\nthree'
    });
    const person = {
      body: 'x'.repeat(400),
      createdAt: '2026-12-01T10:00:00Z',
      user: PERSON
    };
    expect(
      details(node('COD-2', { comments: { nodes: [agent, person] } }))[
        'comment'
      ]
    ).toEqual({
      by: 'person',
      at: '2026-12-01T10:00:00Z',
      text: 'x'.repeat(300) + '…'
    });
  });

  it('reads the comment author from its user, not an `**Agent` prefix', () => {
    const pasted = {
      body: '**Agent: PR ready** pasted',
      createdAt: '2026-12-01T09:00:00Z',
      user: PERSON
    };
    expect(
      details(node('COD-2', { comments: { nodes: [pasted] } }))['comment']
    ).toMatchObject({ by: 'person' });
  });

  it('lists the parent, the children and every blocker', () => {
    const kids = Array.from({ length: 30 }, (_, i) => ({
      identifier: `COD-${100 + i}`
    }));
    const d = details(
      node('COD-2', {
        parent: {
          identifier: 'COD-1',
          title: 'Parent',
          state: { type: 'started' }
        },
        children: {
          nodes: [
            {
              identifier: 'COD-50',
              title: 'Kid',
              state: { type: 'completed' }
            },
            ...kids
          ]
        },
        inverseRelations: {
          nodes: [blocker('COD-9', 'completed'), blocker('COD-8', 'started')]
        }
      })
    );
    expect(d['parent']).toEqual({
      ticket: 'COD-1',
      title: 'Parent',
      state: 'started'
    });
    const children = d['children'] as Array<Record<string, unknown>>;
    expect(children).toHaveLength(25);
    expect(children[0]).toEqual({
      ticket: 'COD-50',
      title: 'Kid',
      state: 'completed'
    });
    expect(children[1]).toEqual({
      ticket: 'COD-100',
      title: null,
      state: null
    });
    expect(d['blockers']).toEqual([
      { ticket: 'COD-9', state: 'completed' },
      { ticket: 'COD-8', state: 'started' }
    ]);
  });
});

describe('not_ready changedAt', () => {
  const hist = (...nodes: Array<Record<string, unknown>>) => ({ nodes });
  const changedAt = (n: unknown, wide: unknown[] = []) =>
    notReady([n], wide)[0]?.['changedAt'];

  it('is the time of a description change', () => {
    const h = hist({
      createdAt: '2026-12-02T10:00:00Z',
      updatedDescription: true
    });
    expect(changedAt(node('COD-2', { history: h }))).toBe(
      '2026-12-02T10:00:00Z'
    );
  });

  it('is the time of a title change', () => {
    const h = hist({ createdAt: '2026-12-03T10:00:00Z', fromTitle: 'Old' });
    expect(changedAt(node('COD-2', { history: h }))).toBe(
      '2026-12-03T10:00:00Z'
    );
  });

  it('takes the newest qualifying entry whatever the list order', () => {
    const a = { createdAt: '2026-12-02T10:00:00Z', updatedDescription: true };
    const b = { createdAt: '2026-12-05T10:00:00Z', fromTitle: 'Old' };
    expect(changedAt(node('COD-2', { history: hist(b, a) }))).toBe(b.createdAt);
    expect(changedAt(node('COD-2', { history: hist(a, b) }))).toBe(b.createdAt);
  });

  it('is null for a label change only, or no history', () => {
    const h = hist({
      createdAt: '2026-12-06T10:00:00Z',
      addedLabels: [{ name: 'bug' }],
      updatedDescription: null,
      fromTitle: null
    });
    expect(changedAt(node('COD-2', { history: h }))).toBeNull();
    expect(changedAt(node('COD-2'))).toBeNull();
  });

  it('reads the history of the wide node when the input has none', () => {
    const h = hist({
      createdAt: '2026-12-04T10:00:00Z',
      updatedDescription: true
    });
    expect(changedAt(node('COD-2'), [node('COD-2', { history: h })])).toBe(
      '2026-12-04T10:00:00Z'
    );
  });
});

describe('not_ready details', () => {
  it('prefers the wide node over the row’s own', () => {
    const [row] = notReady(
      [node('COD-2', { description: 'narrow' })],
      [node('COD-2', { description: 'wide' })]
    );
    expect(row?.['details']).toMatchObject({ description: 'wide' });
    const [own] = notReady([node('COD-2', { description: 'narrow' })]);
    expect(own?.['details']).toMatchObject({ description: 'narrow' });
  });
});

describe('card_details_map', () => {
  it('keeps open agent-labelled COD tickets of this repo, the wide node first', () => {
    const map = run(
      `card_details_map(${JSON.stringify([
        node('COD-1', { labels: labels('agent:ready'), description: 'wide' }),
        node('COD-5', { labels: labels('agent:ready', 'enjinex') }),
        node('COD-6', {
          labels: labels('agent:ready'),
          state: { type: 'completed' }
        }),
        node('COD-7'),
        node('ABC-8', { labels: labels('agent:ready') })
      ])})`,
      [
        node('COD-1', { labels: labels('agent:ready'), description: 'narrow' }),
        node('COD-2', { labels: labels('agent:review') })
      ]
    ) as Record<string, Record<string, unknown>>;
    expect(Object.keys(map).sort()).toEqual(['COD-1', 'COD-2']);
    expect(map['COD-1']).toMatchObject({ description: 'wide' });
  });
});

describe('agent_work', () => {
  const blockerNode = (body: string) => ({
    labels: { nodes: [] },
    children: { nodes: [] },
    agentComments: { nodes: [{ body }] }
  });

  it('does not count a dismissal on the desk as agent work', () => {
    expect(
      run(
        'agent_work',
        blockerNode('**Agent: dismissed on the desk** stale (mac)')
      )
    ).toBe(false);
    expect(run('agent_work', blockerNode('**Agent: PR ready** done'))).toBe(
      true
    );
  });
});
