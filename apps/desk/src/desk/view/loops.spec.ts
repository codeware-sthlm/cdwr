import { describe, expect, it } from 'vitest';

import { GH_PR } from '../constants';
import { model } from '../model';
import { parseApplyList } from '../parsers';
import type { DeskState } from '../state';
import type { QueueView } from '../types';

import { NOW, activity, filled, gap, runs, view } from './fixtures';
import {
  type Loop,
  NO_LOOP_FILTER,
  liveLoopFilter,
  loopKinds,
  loopRows,
  loopsOf,
  siteLoops
} from './loops';

const HOUR = 36e5;
const ago = (hours: number): string =>
  new Date(NOW.getTime() - hours * HOUR).toISOString();

const MIGRATION =
  'supabase-migration tools/cdwr/agent-queue/supabase/migrations/20261229120000_suggest_lanes.sql';
const STOPPED = `COD-1309's apply list stopped at ${MIGRATION}: ERROR: must be owner of table suggest_lanes`;

/** The apply list of a PR-ready comment with these item lines */
const applyList = (...lines: string[]) =>
  parseApplyList([
    {
      body: ['**Agent: PR ready**', '', 'Apply list:', ...lines].join('\n'),
      createdAt: '1'
    }
  ]);

/** A queue view with nothing on it, so a case adds only what it is about */
const bare = (over: Partial<QueueView> = {}): QueueView =>
  view({
    next: [],
    parked: [],
    held: { tickets: [], free: [] },
    table: { before: [], label: [], after: [] },
    ...over
  });

type World = {
  view?: QueueView;
  /** watch.json entries by ticket, as the host stores them */
  watch?: Record<string, unknown>;
  /** deploy.json records by host */
  deploys?: Record<string, unknown>;
  apply?: Record<string, string[]>;
};

/** A state on `view`, with the hosts' watch and deploy records and the apply lists the desk read from Linear */
const world = (w: World = {}): DeskState => {
  const s = filled();
  s.data.runs = {
    ...runs(w.view ?? bare()),
    watches: w.watch ? [{ host: 'nuc', at: ago(0), watch: w.watch }] : [],
    deploys: Object.entries(w.deploys ?? {}).map(([host, deploy]) => ({
      host,
      at: ago(0),
      deploy
    }))
  };
  for (const [ticket, lines] of Object.entries(w.apply ?? {}))
    s.liveApply.set(ticket, applyList(...lines));
  return s;
};

const loops = (s: DeskState, sites: Parameters<typeof loopsOf>[3] = []) =>
  loopsOf(model(s, NOW), s.details, NOW, sites);

const ids = (l: readonly Loop[]) => l.map((x) => x.id);

const merged = (over: Record<string, unknown> = {}) => ({
  pr: 900,
  state: 'merged',
  ...over
});

describe("today's rows", () => {
  it('map onto loops, broken first, then waiting', () => {
    const s = filled();
    s.data.runs = runs(
      view({
        audit: [gap('COD-2', 'stale')],
        blocked: [{ ticket: 'COD-8', blockers: ['COD-2'] }]
      })
    );
    const found = loops(s);
    expect(found.map((l) => [l.id, l.kind, l.group])).toEqual([
      ['gap:COD-2', 'gap', 'broken'],
      ['review:COD-3', 'review', 'waiting'],
      ['handoff:COD-5', 'handoff', 'waiting'],
      ['plan:COD-4', 'plan', 'waiting'],
      ['label:COD-6', 'label', 'waiting'],
      ['approved:COD-8', 'approved', 'watching']
    ]);
  });

  it('leave a snoozed row out', () => {
    const s = filled();
    // No gate activity, so the snooze still holds
    s.data.activity = { ...activity, rows: [] };
    s.data.snoozes = [
      {
        ticket: 'COD-3',
        kind: 'review',
        event_at: null,
        at: NOW.toISOString(),
        actor: 'desk'
      }
    ];
    expect(ids(loops(s))).not.toContain('review:COD-3');
    expect(ids(loops(s))).toContain('handoff:COD-5');
  });

  it('carry the row`s button, its gate time and its line', () => {
    const [review] = loops(filled()).filter((l) => l.kind === 'review');
    expect(review).toMatchObject({
      ticket: 'COD-3',
      action: { kind: 'merge', label: 'Merge', target: 'COD-3' },
      why: 'PR #7'
    });
  });

  it('turn a review with steps due before the merge into before-merge', () => {
    const s = world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [
            {
              ticket: 'COD-3',
              kind: 'pr',
              pr: 7,
              before: ['apply the migration', 'run the seed']
            }
          ]
        }
      })
    });
    expect(loops(s)).toMatchObject([
      {
        id: 'before-merge:COD-3',
        kind: 'before-merge',
        group: 'waiting',
        why: '2 steps before the merge: apply the migration, run the seed'
      }
    ]);
  });

  it('offer Merge on a review nothing holds', () => {
    const s = world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-3', kind: 'pr', pr: 7 }]
        }
      })
    });
    expect(loops(s)[0]).toMatchObject({
      kind: 'review',
      action: { kind: 'merge', target: 'COD-3' }
    });
  });

  it('list a question and a request', () => {
    const s = world({
      view: bare({
        table: {
          before: [{ ticket: 'COD-4', kind: 'question' }],
          label: [],
          after: []
        },
        requests: [
          {
            ticket: 'COD-2',
            title: null,
            at: ago(1),
            why: 'label it',
            items: [
              {
                n: 1,
                kind: 'label',
                target: 'COD-6',
                label: 'agent:ready',
                action: 'label COD-6 agent:ready',
                reason: null,
                at: ago(1)
              }
            ]
          }
        ]
      })
    });
    expect(loops(s).map((l) => [l.id, l.kind, l.group])).toEqual([
      ['request:COD-2', 'request', 'waiting'],
      ['question:COD-4', 'question', 'waiting']
    ]);
  });

  it('leave out a row that waits on nothing since you answered it', () => {
    const s = filled();
    const m = model(s, NOW);
    const answered = {
      ...m,
      answered: new Map([['COD-4', '2026-10-29T11:58:00']])
    };
    expect(ids(loopsOf(answered, s.details, NOW))).not.toContain('plan:COD-4');
    expect(ids(loopsOf(m, s.details, NOW))).toContain('plan:COD-4');
  });
});

describe('apply-stopped', () => {
  const stopped = gap('COD-1309', 'apply-stopped', {
    what: STOPPED,
    since: '2026-12-29T12:00:00Z'
  });
  const refused = {
    items: [
      { spec: MIGRATION, status: 'refused', outcome: 'ERROR: must be owner' }
    ],
    invalid: null,
    done: false,
    stoppedAt: '2026-12-29T12:00:00Z'
  };
  const handoffs = (items: string[] = []) => ({
    ticket: 'COD-1309',
    kind: 'handoffs' as const,
    items
  });

  it("is one broken loop, with no hand-off loop, for COD-1309's stopped migration", () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION} · ERROR: must be owner`] }
    });
    expect(loops(s)).toEqual([
      {
        id: 'apply-stopped:COD-1309',
        kind: 'apply-stopped',
        group: 'broken',
        ticket: 'COD-1309',
        since: '2026-12-29T12:00:00Z',
        title: null,
        why: STOPPED,
        detail: 'ERROR: must be owner',
        action: {
          kind: 'apply-retry',
          label: 'Retry apply',
          target: 'COD-1309'
        }
      }
    ]);
  });

  it('says the refused item and the items left after it', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: {
        'COD-1309': merged({
          apply: {
            ...refused,
            items: [
              { ...refused.items[0], outcome: 'dry run: must be owner' },
              { spec: 'supabase-migration b.sql', status: 'pending' }
            ]
          }
        })
      },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION} · ERROR: must be owner`] }
    });
    expect(loops(s)[0].detail).toBe(
      'dry run: must be owner · 1 item left after it'
    );
  });

  it('falls back to the gap`s words when the refused item has no note', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: {
        'COD-1309': merged({
          apply: {
            ...refused,
            items: [{ ...refused.items[0], outcome: '' }]
          }
        })
      },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION} · ERROR: must be owner`] }
    });
    expect(loops(s)[0].detail).toBe(STOPPED);
  });

  it('leaves the items a stopped list holds up out of a hand-off`s due time', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: {
        'COD-1309': [
          `- [ ] ${MIGRATION} · ERROR: must be owner`,
          '- [ ] scale cdwr-cms 2 after-deploy'
        ]
      }
    });
    expect(loops(s).find((l) => l.kind === 'handoff')?.detail).toBe(
      '1 open · due after deploy'
    );
  });

  it('offers no Retry apply on a list the scheduler refuses to retry', () => {
    const s = world({
      view: bare({
        audit: [{ ...stopped, retry: false }],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION} · ERROR: must be owner`] }
    });
    expect(loops(s)[0]?.action).toBeNull();
  });

  it('offers no Retry apply while a retry of the ticket is pending', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION} · ERROR: must be owner`] }
    });
    const m = model(s, NOW);
    const pending = {
      ...m,
      applyRetries: new Map([['COD-1309', { state: 'pending' as const }]])
    };
    expect(
      loopsOf(pending, s.details, NOW).map((l) => [l.id, l.action])
    ).toEqual([['apply-stopped:COD-1309', null]]);
  });

  it('keeps a hand-off loop for what else is open, counting the stuck item once', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs(['run the e2e'])] }
      }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: {
        'COD-1309': [
          `- [ ] ${MIGRATION} · ERROR: must be owner`,
          '- [ ] secret-set X'
        ]
      }
    });
    const found = loops(s);
    expect(found.map((l) => [l.id, l.group])).toEqual([
      ['apply-stopped:COD-1309', 'broken'],
      ['handoff:COD-1309', 'waiting']
    ]);
    expect(found[1].why).toBe('2 open');
  });

  it('holds up every open item of an invalid list', () => {
    const s = world({
      view: bare({
        audit: [
          gap('COD-1309', 'apply-stopped', {
            what: "COD-1309's apply list was not applied: unknown kind x"
          })
        ],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      watch: {
        'COD-1309': merged({
          apply: { items: [], invalid: 'unknown kind x', done: false }
        })
      },
      apply: { 'COD-1309': ['- [ ] x a', '- [ ] y b'] }
    });
    expect(ids(loops(s))).toEqual(['apply-stopped:COD-1309']);
    expect(loops(s)[0].since).toBeNull();
  });

  it('names the stuck item from the gap when the watch has no list', () => {
    const s = world({
      view: bare({
        audit: [stopped],
        table: { before: [], label: [], after: [handoffs()] }
      }),
      apply: { 'COD-1309': [`- [ ] ${MIGRATION}`] }
    });
    expect(ids(loops(s))).toEqual(['apply-stopped:COD-1309']);
  });

  it('is no loop once the gap is gone, and the hand-off shows again', () => {
    const s = world({
      view: bare({ table: { before: [], label: [], after: [handoffs()] } }),
      watch: { 'COD-1309': merged({ apply: refused }) },
      apply: { 'COD-1309': [`- [ ] ${MIGRATION}`] }
    });
    expect(loops(s).map((l) => [l.id, l.why])).toEqual([
      ['handoff:COD-1309', '1 open']
    ]);
  });

  it('is no loop for a candidate gap', () => {
    const s = world({
      view: bare({ audit: [{ ...stopped, candidate: true }] })
    });
    expect(loops(s)).toEqual([]);
  });
});

describe('after-merge', () => {
  const next = (detail: string | null) => [
    { ticket: 'COD-5', reason: 'merge checks', detail }
  ];

  it('is a watching loop for a merged ticket with checks left, since the merge', () => {
    const s = world({
      view: bare({ next: next('2 left') }),
      watch: {
        'COD-5': merged({
          mergedAt: '2026-12-29T09:00:00Z',
          at: '2026-12-29T11:40:00Z'
        })
      }
    });
    expect(loops(s)).toEqual([
      {
        id: 'after-merge:COD-5',
        kind: 'after-merge',
        group: 'watching',
        ticket: 'COD-5',
        since: '2026-12-29T09:00:00Z',
        title: null,
        why: '2 checks after the merge',
        detail: '→ closes when 2 checks after the merge are done',
        action: null
      }
    ]);
  });

  it('counts one check, and one without a count', () => {
    expect(loops(world({ view: bare({ next: next('1 left') }) }))[0].why).toBe(
      '1 check after the merge'
    );
    expect(loops(world({ view: bare({ next: next(null) }) }))[0]).toMatchObject(
      { why: 'checks after the merge', since: null }
    );
  });

  it('closes when the queue no longer picks the checks', () => {
    expect(loops(world({ view: bare({ next: [] }) }))).toEqual([]);
  });

  it('leaves out every other pick', () => {
    const s = world({
      view: bare({ next: [{ ticket: 'COD-1', reason: 'ready' }] })
    });
    expect(loops(s)).toEqual([]);
  });
});

describe('deploy-failed on a ticket', () => {
  const live = (state: string) => ({
    at: '2026-12-29T10:00:00Z',
    done: false,
    targets: [
      { target: 'cdwr-cms', kind: 'fly', sha: null, state: 'live', run: null },
      { target: 'cdwr-desk', kind: 'desk-image', sha: null, state, run: null }
    ]
  });

  it('is a broken loop that names the failed targets', () => {
    const s = world({ watch: { 'COD-5': merged({ live: live('failed') }) } });
    expect(loops(s)).toEqual([
      {
        id: 'deploy-failed:COD-5',
        kind: 'deploy-failed',
        group: 'broken',
        ticket: 'COD-5',
        since: '2026-12-29T10:00:00Z',
        title: null,
        why: 'deploy failed: cdwr-desk',
        detail: 'cdwr-desk',
        action: null
      }
    ]);
  });

  it.each(['live', 'deploying', 'unknown'])(
    'is no loop while the target is %s',
    (state) => {
      const s = world({ watch: { 'COD-5': merged({ live: live(state) }) } });
      expect(loops(s)).toEqual([]);
    }
  );

  it('is no loop for a PR that is not merged', () => {
    const s = world({
      watch: { 'COD-5': merged({ state: 'open', live: live('failed') }) }
    });
    expect(loops(s)).toEqual([]);
  });
});

describe('deploy-failed on a host', () => {
  const image = (over: Record<string, unknown> = {}) => ({
    tag: 'sha-a',
    previous: 'sha-b',
    at: ago(1),
    by: 'self',
    phase: 'ok',
    reason: null,
    failed: null,
    ...over
  });
  const desk = (phase: string, hours: number) => ({
    tag: 'sha-d',
    previous: 'sha-c',
    at: ago(hours),
    phase,
    reason: 'unhealthy',
    failed: 'sha-e'
  });
  const hostLoops = (deploy: unknown) =>
    loops(world({ deploys: { nuc: deploy } }));

  it('watches a desk image rolled back an hour ago', () => {
    expect(hostLoops(image({ desk: desk('rolled-back', 1) }))).toEqual([
      {
        id: 'deploy:nuc:desk',
        kind: 'deploy-failed',
        group: 'watching',
        ticket: null,
        since: ago(1),
        title: null,
        why: "nuc's desk image rolled back: unhealthy",
        detail: null,
        action: null,
        deploy: { image: 'desk', phase: 'rolled-back' }
      }
    ]);
  });

  it('closes when a later tag is recorded ok', () => {
    expect(hostLoops(image({ desk: desk('ok', 0.5) }))).toEqual([]);
  });

  it('breaks a desk image rolled back 25 hours ago', () => {
    expect(hostLoops(image({ desk: desk('rolled-back', 25) }))).toMatchObject([
      {
        id: 'deploy:nuc:desk',
        group: 'broken',
        since: ago(25),
        deploy: { image: 'desk', phase: 'rolled-back' }
      }
    ]);
  });

  it('breaks a stuck desk image after 24 hours, and not before', () => {
    expect(hostLoops(image({ desk: desk('stuck', 23.9) }))[0]).toMatchObject({
      group: 'watching',
      why: "nuc's desk image is stuck: unhealthy",
      deploy: { image: 'desk', phase: 'stuck' }
    });
    expect(hostLoops(image({ desk: desk('stuck', 24) }))[0].group).toBe(
      'broken'
    );
  });

  it('watches the agent image the same way', () => {
    expect(
      hostLoops(image({ phase: 'rolled-back', reason: 'unhealthy' }))
    ).toMatchObject([
      {
        id: 'deploy:nuc:agent',
        group: 'watching',
        why: "nuc's agent image rolled back: unhealthy",
        deploy: { image: 'agent', phase: 'rolled-back' }
      }
    ]);
    expect(hostLoops(image({ phase: 'stuck', at: ago(30) }))[0]).toMatchObject({
      id: 'deploy:nuc:agent',
      group: 'broken',
      deploy: { image: 'agent', phase: 'stuck' }
    });
  });

  it('is no loop while the first run on a new tag is still checking', () => {
    expect(hostLoops(image({ phase: 'checking' }))).toEqual([]);
  });

  it('breaks on a failed NUC apply until main changes, and closes on an ok one', () => {
    const nuc = (phase: string) => ({
      sha: 'abc',
      main: 'def',
      at: ago(2),
      phase,
      reason: 'migration refused'
    });
    expect(hostLoops(image({ nuc: nuc('failed') }))).toEqual([
      {
        id: 'deploy:nuc:nuc',
        kind: 'deploy-failed',
        group: 'broken',
        ticket: null,
        since: ago(2),
        title: null,
        why: "nuc's apply of main failed: migration refused",
        detail: null,
        action: null,
        deploy: { image: 'nuc', phase: 'failed' }
      }
    ]);
    expect(hostLoops(image({ nuc: nuc('ok') }))).toEqual([]);
  });

  it('puts a record the desk cannot read to no loop', () => {
    expect(hostLoops({ tag: 'x' })).toEqual([]);
  });

  it('watches a production tenant`s deploy problem while it stands', () => {
    const problem = {
      key: 'acme:deploy-behind',
      row: 'acme',
      kind: 'deploy-behind',
      severity: 'warn',
      title: 'The newest deploy of main failed for cdwr-cms-acme',
      evidence: [],
      threshold: '',
      actions: []
    } as const;
    const s = world();
    expect(
      loops(s, [problem, { ...problem, key: 'acme:cert', kind: 'cert' }])
    ).toEqual([
      {
        id: 'deploy:site:acme:deploy-behind',
        kind: 'deploy-failed',
        group: 'watching',
        ticket: null,
        since: null,
        title: null,
        why: problem.title,
        detail: null,
        action: null
      }
    ]);
    expect(loops(s, [])).toEqual([]);
  });

  it('gives a tenant deploy loop no host image', () => {
    const problem = {
      key: 'acme:deploy',
      row: 'acme',
      kind: 'deploy',
      severity: 'warn',
      title: 'The newest deploy failed',
      evidence: [],
      threshold: '',
      actions: []
    } as const;
    expect(siteLoops([problem, { ...problem, kind: 'cert' }])).toEqual([
      {
        id: 'deploy:site:acme:deploy',
        kind: 'deploy-failed',
        group: 'watching',
        ticket: null,
        since: null,
        title: null,
        why: problem.title,
        detail: null,
        action: null
      }
    ]);
    expect(siteLoops([])).toEqual([]);
  });
});

describe('merge-queue', () => {
  const entry = (autoMerge: unknown, over: Record<string, unknown> = {}) => ({
    pr: 7,
    state: 'open',
    autoMerge,
    ...over
  });
  const dropped = {
    tries: 2,
    removed: { at: '2026-12-29T11:00:00Z', reason: 'checks failed' },
    held: 'merge queue refused twice'
  };

  it('is a broken loop for a PR the watch gave up on', () => {
    expect(loops(world({ watch: { 'COD-3': entry(dropped) } }))).toEqual([
      {
        id: 'merge-queue:COD-3',
        kind: 'merge-queue',
        group: 'broken',
        ticket: 'COD-3',
        since: '2026-12-29T11:00:00Z',
        title: 'Title of COD-3',
        why: 'the merge queue dropped PR #7: checks failed',
        detail:
          'PR #7 · dropped by the merge queue: checks failed · handed over: merge queue refused twice',
        action: null
      }
    ]);
  });

  it.each([
    [
      'a retry the watch still makes',
      { ...dropped, tries: 1, held: undefined }
    ],
    ['an enqueue the queue did not drop', { tries: 1 }]
  ])('is no loop for %s', (_name, autoMerge) => {
    expect(loops(world({ watch: { 'COD-3': entry(autoMerge) } }))).toEqual([]);
  });

  it.each(['merged', 'closed', 'queued'])(
    'closes when the PR is %s',
    (state) => {
      expect(
        loops(world({ watch: { 'COD-3': entry(dropped, { state }) } }))
      ).toEqual([]);
    }
  );
});

describe('the second line of a row', () => {
  const review = (over: Record<string, unknown> = {}) =>
    world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-3', kind: 'pr', pr: 7, ...over }]
        }
      }),
      watch: { 'COD-3': { pr: 7, state: 'open', ci: 'SUCCESS' } }
    });

  it('names the PR, the protected path and the checks of a review, and asks for the approval on GitHub', () => {
    const [l] = loops(
      review({
        reviewRequired: true,
        reviewPaths: ['tools/cdwr/agent-queue/chat.sh'],
        held: "needs Håkan's approval on GitHub (tools/cdwr/agent-queue/chat.sh)"
      })
    );
    expect(l).toMatchObject({
      kind: 'review',
      detail:
        'PR #7 · kernel path tools/cdwr/agent-queue/chat.sh · checks green',
      action: {
        kind: 'approve-pr',
        label: 'Approve on GitHub',
        target: 'https://github.com/codeware-sthlm/cdwr/pull/7'
      }
    });
    expect(typeof l.title).toBe('string');
  });

  it('reads the ruleset`s hold from `held` alone in a view without reviewRequired', () => {
    const [l] = loops(
      review({
        reviewPaths: ['tools/cdwr/agent-queue/chat.sh'],
        held: "needs Håkan's approval on GitHub (tools/cdwr/agent-queue/chat.sh)"
      })
    );
    expect(l).toMatchObject({
      detail:
        'PR #7 · kernel path tools/cdwr/agent-queue/chat.sh · checks green',
      action: { kind: 'approve-pr', target: GH_PR + 7 }
    });
  });

  it('reads the checks of the row`s own PR only', () => {
    const s = world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-3', kind: 'pr', pr: 7 }]
        }
      }),
      watch: { 'COD-3': { pr: 6, state: 'open', ci: 'SUCCESS' } }
    });
    expect(loops(s)[0].detail).toBe('PR #7');
  });

  it.each([
    ['PENDING', 'checks running'],
    ['TIMED_OUT', 'checks running'],
    ['FAILURE', 'checks failing']
  ])('says %s checks as the phone does', (ci, text) => {
    const s = world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-3', kind: 'pr', pr: 7 }]
        }
      }),
      watch: { 'COD-3': { pr: 7, state: 'open', ci } }
    });
    expect(loops(s)[0].detail).toBe(`PR #7 · ${text}`);
  });

  it('keeps Merge on a review the ruleset does not hold', () => {
    expect(loops(review())[0]).toMatchObject({
      detail: 'PR #7 · checks green',
      action: { kind: 'merge' }
    });
  });

  it('adds the steps due before the merge to a before-merge row', () => {
    expect(loops(review({ before: ['run the seed'] }))[0]).toMatchObject({
      kind: 'before-merge',
      detail: 'PR #7 · 1 step before the merge: run the seed · checks green'
    });
  });

  it('names the blockers an approved plan waits on without the line`s own separator', () => {
    const s = filled();
    s.data.runs = runs(
      view({ blocked: [{ ticket: 'COD-8', blockers: ['COD-2'] }] })
    );
    const l = loops(s).find((x) => x.id === 'approved:COD-8');
    expect(l?.detail).toMatch(/^→ closes when COD-2( PR \d+)? is done$/);
    expect(l?.detail).not.toContain(' · ');
  });

  it('counts the hand-offs open, with when they are due', () => {
    const s = world({
      view: bare({
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-5', kind: 'handoffs', items: ['a', 'b'] }]
        }
      })
    });
    expect(loops(s)[0]).toMatchObject({
      kind: 'handoff',
      detail: '2 open'
    });
  });

  it('says plan ready for a plan without a Status table', () => {
    const s = world({
      view: bare({
        table: {
          before: [{ ticket: 'COD-4', kind: 'plan' }],
          label: [],
          after: []
        }
      })
    });
    expect(loops(s)[0]).toMatchObject({ kind: 'plan', detail: 'plan ready' });
  });
});

describe('command-refused', () => {
  const s = filled();
  const m = model(s, NOW);
  const withRefused = (dismissedCommands: ReadonlySet<number> = new Set()) => ({
    ...m,
    dismissedCommands,
    prCommands: new Map([
      [
        'COD-3 7 merge',
        {
          state: 'refused' as const,
          note: 'checks failing',
          id: 41,
          host: 'nuc',
          kind: 'merge',
          args: { ticket: 'COD-3', pr: 7 }
        }
      ],
      ['COD-3 7 copilot', { state: 'pending' as const }],
      ['COD-5 9 rerun', { state: 'applied' as const, at: null }]
    ]),
    platformCommands: new Map([
      [
        'restart cdwr-cms-acme',
        {
          state: 'refused' as const,
          note: 'no such app',
          id: 42,
          host: 'nuc',
          kind: 'restart',
          args: { tenant: 'acme', app: 'cdwr-cms-acme' }
        }
      ]
    ])
  });

  it('is a broken loop per refused command, a ticket`s with its ticket', () => {
    expect(
      loopsOf(withRefused(), s.details, NOW)
        .filter((l) => l.kind === 'command-refused')
        .map((l) => [l.id, l.group, l.ticket, l.why])
    ).toEqual([
      ['command-refused:COD-3 7 merge', 'broken', 'COD-3', 'checks failing'],
      ['command-refused:restart cdwr-cms-acme', 'broken', null, 'no such app']
    ]);
  });

  it('offers Resend on a resendable kind, Dismiss alone on a restart', () => {
    expect(
      loopsOf(withRefused(), s.details, NOW)
        .filter((l) => l.kind === 'command-refused')
        .map((l) => l.action)
    ).toEqual([
      { kind: 'resend', label: 'Resend', target: '41' },
      { kind: 'command-dismiss', label: 'Dismiss', target: '42' }
    ]);
  });

  it('leaves out a refused command that was dismissed', () => {
    expect(
      loopsOf(withRefused(new Set([41])), s.details, NOW)
        .filter((l) => l.kind === 'command-refused')
        .map((l) => l.id)
    ).toEqual(['command-refused:restart cdwr-cms-acme']);
  });

  it('is no loop once the command is not refused', () => {
    expect(
      loopsOf(m, s.details, NOW).filter((l) => l.kind === 'command-refused')
    ).toEqual([]);
  });
});

describe('order', () => {
  it('is broken, waiting, then watching, each in its source`s order', () => {
    const s = world({
      view: bare({
        next: [{ ticket: 'COD-5', reason: 'merge checks', detail: '1 left' }],
        audit: [gap('COD-2', 'stale')],
        table: {
          before: [{ ticket: 'COD-4', kind: 'plan' }],
          label: [],
          after: []
        }
      }),
      watch: {
        'COD-7': merged({
          live: {
            at: ago(1),
            done: false,
            targets: [
              {
                target: 'cdwr-cms',
                kind: 'fly',
                sha: null,
                state: 'failed',
                reason: null,
                run: null
              }
            ]
          }
        })
      }
    });
    expect(loops(s).map((l) => [l.group, l.id])).toEqual([
      ['broken', 'gap:COD-2'],
      ['broken', 'deploy-failed:COD-7'],
      ['waiting', 'plan:COD-4'],
      ['watching', 'after-merge:COD-5']
    ]);
  });

  it('gives every loop a distinct id', () => {
    const found = loops(filled());
    expect(new Set(ids(found)).size).toBe(found.length);
  });
});

describe('loopRows', () => {
  const loop = (
    id: string,
    group: Loop['group'],
    since: string | null,
    kind: Loop['kind'] = 'gap'
  ): Loop => ({
    id,
    kind,
    group,
    ticket: null,
    since,
    title: null,
    why: id,
    detail: null,
    action: null
  });
  const all = [
    loop('w-new', 'watching', ago(1), 'approved'),
    loop('b-undated', 'broken', null),
    loop('u-new', 'waiting', ago(2), 'plan'),
    loop('b-old', 'broken', ago(9)),
    loop('u-old', 'waiting', ago(5), 'review'),
    loop('b-undated-2', 'broken', null)
  ];

  it('sorts by group, then oldest first, undated last and otherwise stable', () => {
    expect(ids(loopRows(all, NO_LOOP_FILTER))).toEqual([
      'b-old',
      'b-undated',
      'b-undated-2',
      'u-old',
      'u-new',
      'w-new'
    ]);
  });

  it('keeps the group and the kind asked for', () => {
    expect(ids(loopRows(all, { group: 'waiting', kind: 'any' }))).toEqual([
      'u-old',
      'u-new'
    ]);
    expect(ids(loopRows(all, { group: 'any', kind: 'plan' }))).toEqual([
      'u-new'
    ]);
    expect(ids(loopRows(all, { group: 'broken', kind: 'plan' }))).toEqual([]);
  });

  it('falls back to any for a group or kind whose last loop closed', () => {
    expect(liveLoopFilter(all, { group: 'waiting', kind: 'plan' })).toEqual({
      group: 'waiting',
      kind: 'plan'
    });
    expect(
      liveLoopFilter(all, { group: 'waiting', kind: 'merge-queue' })
    ).toEqual({ group: 'waiting', kind: 'any' });
    const left = all.filter((l) => l.group !== 'watching');
    expect(liveLoopFilter(left, { group: 'watching', kind: 'any' })).toEqual(
      NO_LOOP_FILTER
    );
  });

  it('lists the kinds present in the order they first appear', () => {
    expect(loopKinds(all)).toEqual(['approved', 'gap', 'plan', 'review']);
  });
});
