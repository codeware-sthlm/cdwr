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
