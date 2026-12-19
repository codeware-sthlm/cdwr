import {
  type DecideInput,
  type DeployInput,
  type FlyInput,
  type RunInfo,
  decide,
  flyInputsOf,
  isDone,
  laterHeads,
  mergedPrFor,
  runningShas,
  summarise
} from './deployed.logic';

const MERGE = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const OLDER = 'c'.repeat(40);
const MERGED_AT = '2026-12-15T10:00:00Z';

const fly = (app: string, ...shas: (string | null)[]): FlyInput => ({
  app,
  machines: shas.map((sha) => ({ state: 'started', sha }))
});

const run = (
  workflow: string,
  conclusion: string | null,
  extra: Partial<RunInfo> = {}
): RunInfo => ({
  path: `.github/workflows/${workflow}`,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  url: `https://github.test/${workflow}/${conclusion ?? 'running'}`,
  createdAt: '2026-12-15T10:01:00Z',
  headSha: MERGE,
  ...extra
});

const deploy = (over: Partial<DeployInput> = {}): DeployInput => ({
  host: 'nuc',
  tag: `sha-${MERGE.slice(0, 7)}`,
  phase: 'ok',
  reason: null,
  ...over
});

const input = (over: Partial<DecideInput>): DecideInput => ({
  mergeSha: MERGE,
  mergedAt: MERGED_AT,
  fly: [],
  deploys: [],
  contains: {},
  runs: null,
  ...over
});

const runs = (own: RunInfo[], later: RunInfo[] = []) => ({
  ok: true as const,
  own,
  later
});

describe('decide', () => {
  const cases: {
    name: string;
    input: DecideInput;
    expected: { target: string; state: string; reason?: string | RegExp }[];
  }[] = [
    {
      name: 'live when the running commit contains the merge',
      input: input({
        fly: [fly('cdwr-cms', MERGE)],
        contains: { [MERGE]: true }
      }),
      expected: [{ target: 'cdwr-cms', state: 'live' }]
    },
    {
      name: 'superseded by a later merge is live',
      input: input({
        fly: [fly('cdwr-cms', NEWER)],
        contains: { [NEWER]: true }
      }),
      expected: [{ target: 'cdwr-cms', state: 'live' }]
    },
    {
      name: 'a desk-only change leaves cms on an older commit not affected',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', 'success')])
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'no Fly run at all is not affected',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([])
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'a failed own Fly run is failed',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', 'failure')])
      }),
      expected: [{ target: 'cdwr-cms', state: 'failed' }]
    },
    {
      name: 'a failed own Fly run that a later green run followed is not affected',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs(
          [run('fly-deployment.yml', 'failure')],
          [
            run('fly-deployment.yml', 'success', {
              createdAt: '2026-12-15T11:00:00Z'
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'a later green run on a commit without the merge does not recover a failed one',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false, [NEWER]: false },
        runs: runs(
          [run('fly-deployment.yml', 'failure')],
          [
            run('fly-deployment.yml', 'success', {
              createdAt: '2026-12-15T11:00:00Z',
              headSha: NEWER
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'failed' }]
    },
    {
      name: 'a later green run whose commit was not compared does not recover a failed one',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs(
          [run('fly-deployment.yml', 'failure')],
          [
            run('fly-deployment.yml', 'success', {
              createdAt: '2026-12-15T11:00:00Z',
              headSha: NEWER
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'failed' }]
    },
    {
      name: 'a later green run on a commit that contains the merge recovers a failed one',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false, [NEWER]: true },
        runs: runs(
          [run('fly-deployment.yml', 'failure')],
          [
            run('fly-deployment.yml', 'success', {
              createdAt: '2026-12-15T11:00:00Z',
              headSha: NEWER
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'a cancelled own Fly run with nothing after it is deploying',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', 'cancelled')])
      }),
      expected: [
        {
          target: 'cdwr-cms',
          state: 'deploying',
          reason: /cancelled; waiting for the next one/
        }
      ]
    },
    {
      name: 'machines stored before the deploy finished are deploying',
      input: input({
        fly: [{ ...fly('cdwr-cms', OLDER), readAt: '2026-12-15T10:20:00Z' }],
        contains: { [OLDER]: false },
        runs: runs([
          run('fly-deployment.yml', 'success', {
            updatedAt: '2026-12-15T10:30:00Z'
          })
        ])
      }),
      expected: [
        {
          target: 'cdwr-cms',
          state: 'deploying',
          reason: 'machines read before the deployment finished'
        }
      ]
    },
    {
      name: 'machines stored after the deploy finished are not affected',
      input: input({
        fly: [{ ...fly('cdwr-cms', OLDER), readAt: '2026-12-15T10:40:00Z' }],
        contains: { [OLDER]: false },
        runs: runs([
          run('fly-deployment.yml', 'success', {
            updatedAt: '2026-12-15T10:30:00Z'
          })
        ])
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'an image on the merge still being checked is deploying',
      input: input({
        deploys: [deploy({ phase: 'checking' })],
        contains: { [MERGE.slice(0, 7)]: true }
      }),
      expected: [{ target: 'agent image (nuc)', state: 'deploying' }]
    },
    {
      name: 'a cancelled image build is deploying, not failed',
      input: input({
        deploys: [deploy({ tag: `sha-${OLDER.slice(0, 7)}` })],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('agent-host-image.yml', 'cancelled')])
      }),
      expected: [{ target: 'agent image (nuc)', state: 'deploying' }]
    },
    {
      name: 'a timed out own Fly run is failed',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', 'timed_out')])
      }),
      expected: [{ target: 'cdwr-cms', state: 'failed' }]
    },
    {
      name: 'an own Fly run in progress is deploying',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', null)])
      }),
      expected: [{ target: 'cdwr-cms', state: 'deploying' }]
    },
    {
      name: 'a later Fly run in progress is deploying even when the own one failed',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs(
          [run('fly-deployment.yml', 'failure')],
          [
            run('fly-deployment.yml', null, {
              createdAt: '2026-12-15T11:00:00Z'
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'deploying' }]
    },
    {
      name: 'a later Fly run before the merge is ignored',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs(
          [],
          [
            run('fly-deployment.yml', null, {
              createdAt: '2026-12-15T09:00:00Z'
            })
          ]
        )
      }),
      expected: [{ target: 'cdwr-cms', state: 'not affected' }]
    },
    {
      name: 'machines on two commits are deploying',
      input: input({
        fly: [fly('cdwr-cms', NEWER, OLDER)],
        contains: { [NEWER]: true, [OLDER]: false }
      }),
      expected: [
        {
          target: 'cdwr-cms',
          state: 'deploying',
          reason: 'machines on two commits'
        }
      ]
    },
    {
      name: 'a rollback with no recorded commit is unknown',
      input: input({
        fly: [fly('cdwr-cms', null)],
        runs: runs([run('fly-deployment.yml', 'failure')])
      }),
      expected: [
        { target: 'cdwr-cms', state: 'unknown', reason: /rolled back/ }
      ]
    },
    {
      name: 'a partial machine read only makes that app unknown',
      input: input({
        fly: [{ app: 'cdwr-cms-moon', machines: null }, fly('cdwr-cms', MERGE)],
        contains: { [MERGE]: true }
      }),
      expected: [
        { target: 'cdwr-cms', state: 'live' },
        {
          target: 'cdwr-cms-moon',
          state: 'unknown',
          reason: 'machines not read'
        }
      ]
    },
    {
      name: 'a failed compare is unknown, never failed',
      input: input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: null },
        runs: runs([run('fly-deployment.yml', 'failure')])
      }),
      expected: [
        {
          target: 'cdwr-cms',
          state: 'unknown',
          reason: `could not compare ${OLDER.slice(0, 7)} with the merge`
        }
      ]
    },
    {
      name: 'unread runs make an uncontained app unknown, a contained one stays live',
      input: input({
        fly: [fly('cdwr-cms', OLDER), fly('cdwr-cms-moon', MERGE)],
        contains: { [OLDER]: false, [MERGE]: true },
        runs: { ok: false, reason: 'HTTP 403' }
      }),
      expected: [
        { target: 'cdwr-cms', state: 'unknown', reason: /HTTP 403/ },
        { target: 'cdwr-cms-moon', state: 'live' }
      ]
    },
    {
      name: 'an image tag on the merge is live',
      input: input({
        deploys: [deploy()],
        contains: { [MERGE.slice(0, 7)]: true }
      }),
      expected: [{ target: 'agent image (nuc)', state: 'live' }]
    },
    {
      name: 'an image whose paths filter skipped the build is not affected',
      input: input({
        deploys: [deploy({ tag: `sha-${OLDER.slice(0, 7)}` })],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('fly-deployment.yml', 'success')])
      }),
      expected: [{ target: 'agent image (nuc)', state: 'not affected' }]
    },
    {
      name: 'an image build in progress is deploying',
      input: input({
        deploys: [deploy({ tag: `sha-${OLDER.slice(0, 7)}` })],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('agent-host-image.yml', null)])
      }),
      expected: [{ target: 'agent image (nuc)', state: 'deploying' }]
    },
    {
      name: 'a failed image build is failed',
      input: input({
        deploys: [deploy({ tag: `sha-${OLDER.slice(0, 7)}` })],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('agent-host-image.yml', 'failure')])
      }),
      expected: [{ target: 'agent image (nuc)', state: 'failed' }]
    },
    {
      name: 'an image built and waiting for the self-deploy is deploying',
      input: input({
        deploys: [deploy({ tag: `sha-${OLDER.slice(0, 7)}`, phase: 'ok' })],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('agent-host-image.yml', 'success')])
      }),
      expected: [
        {
          target: 'agent image (nuc)',
          state: 'deploying',
          reason: 'built, waiting for the self-deploy'
        }
      ]
    },
    {
      name: 'an image that rolled back is failed with the host reason',
      input: input({
        deploys: [
          deploy({
            tag: `sha-${OLDER.slice(0, 7)}`,
            phase: 'rolled-back',
            reason: 'health check failed'
          })
        ],
        contains: { [OLDER.slice(0, 7)]: false },
        runs: runs([run('agent-host-image.yml', 'success')])
      }),
      expected: [
        {
          target: 'agent image (nuc)',
          state: 'failed',
          reason: 'health check failed'
        }
      ]
    },
    {
      name: 'the desk image uses desk.phase and its own workflow',
      input: input({
        deploys: [
          deploy({
            tag: `sha-${MERGE.slice(0, 7)}`,
            phase: 'rolled-back',
            reason: 'agent reason',
            desk: {
              tag: `sha-${OLDER.slice(0, 7)}`,
              phase: 'stuck',
              reason: 'desk reason'
            }
          })
        ],
        contains: { [MERGE.slice(0, 7)]: true, [OLDER.slice(0, 7)]: false },
        runs: runs([run('desk-image.yml', 'success')])
      }),
      expected: [
        { target: 'agent image (nuc)', state: 'live' },
        {
          target: 'desk image (nuc)',
          state: 'failed',
          reason: 'desk reason'
        }
      ]
    },
    {
      name: 'rows sort fly first by name, then agent, then desk',
      input: input({
        fly: [fly('cdwr-headless-x', MERGE), fly('cdwr-cms', MERGE)],
        deploys: [
          deploy({
            desk: { tag: `sha-${MERGE.slice(0, 7)}`, phase: 'ok', reason: null }
          })
        ],
        contains: { [MERGE]: true, [MERGE.slice(0, 7)]: true }
      }),
      expected: [
        { target: 'cdwr-cms', state: 'live' },
        { target: 'cdwr-headless-x', state: 'live' },
        { target: 'agent image (nuc)', state: 'live' },
        { target: 'desk image (nuc)', state: 'live' }
      ]
    }
  ];

  it.each(cases)('$name', ({ input: given, expected }) => {
    const rows = decide(given);
    expect(rows.map((r) => r.target)).toEqual(expected.map((e) => e.target));
    rows.forEach((row, i) => {
      const want = expected[i];
      expect(row.state).toBe(want?.state);
      if (typeof want?.reason === 'string')
        expect(row.reason).toBe(want.reason);
      if (want?.reason instanceof RegExp)
        expect(row.reason).toMatch(want.reason);
    });
  });

  it('carries the run url and the short running sha', () => {
    const [row] = decide(
      input({
        fly: [fly('cdwr-cms', OLDER)],
        contains: { [OLDER]: false },
        runs: runs([run('fly-deployment.yml', 'failure')])
      })
    );
    expect(row).toMatchObject({
      sha: OLDER.slice(0, 7),
      run: 'https://github.test/fly-deployment.yml/failure'
    });
  });
});

describe('laterHeads', () => {
  const at = (createdAt: string, extra: Partial<RunInfo> = {}) =>
    run('fly-deployment.yml', 'success', { createdAt, ...extra });

  it('names the unfinished, the newest and the newest green later run, never the merge or an own run', () => {
    const own = at('2026-12-15T10:01:00Z', { headSha: OLDER });
    const read = runs(
      [own],
      [
        own,
        at('2026-12-15T09:00:00Z', { headSha: 'd'.repeat(40) }),
        at('2026-12-15T11:00:00Z', { headSha: NEWER }),
        at('2026-12-15T12:00:00Z', {
          headSha: 'e'.repeat(40),
          status: 'in_progress',
          conclusion: null
        }),
        at('2026-12-15T10:30:00Z', { headSha: MERGE.toUpperCase() }),
        run('desk-image.yml', null, { headSha: 'f'.repeat(40) })
      ]
    );
    expect(laterHeads(read, MERGE, MERGED_AT)).toEqual(['e'.repeat(40), NEWER]);
  });

  it('is empty when the runs were not read', () => {
    expect(laterHeads(null, MERGE, MERGED_AT)).toEqual([]);
    expect(laterHeads({ ok: false, reason: 'x' }, MERGE, MERGED_AT)).toEqual(
      []
    );
  });
});

describe('isDone and summarise', () => {
  it('is done when every target is live or not affected', () => {
    const base = {
      target: 't',
      kind: 'fly' as const,
      sha: null,
      reason: null,
      run: null
    };
    expect(isDone([])).toBe(false);
    expect(
      isDone([
        { ...base, state: 'live' },
        { ...base, state: 'not affected' }
      ])
    ).toBe(true);
    expect(
      isDone([
        { ...base, state: 'live' },
        { ...base, state: 'unknown' }
      ])
    ).toBe(false);
  });

  it('counts the states in a fixed order', () => {
    const base = {
      target: 't',
      kind: 'fly' as const,
      sha: null,
      reason: null,
      run: null
    };
    expect(
      summarise({
        ticket: 'COD-9',
        pr: 1,
        sha: MERGE,
        mergedAt: null,
        at: '',
        done: false,
        targets: [
          { ...base, state: 'not affected' },
          { ...base, state: 'live' },
          { ...base, state: 'live' },
          { ...base, state: 'deploying' }
        ]
      })
    ).toBe('COD-9 aaaaaaa: 2 live, 1 deploying, 1 not affected');
  });
});

describe('mergedPrFor', () => {
  const pr = (number: number, body: string, mergedAt = MERGED_AT) => ({
    number,
    body,
    mergedAt
  });

  it('keeps the PR that closes the ticket as a whole word', () => {
    expect(
      mergedPrFor('COD-12', [
        pr(1, 'Closes COD-123'),
        pr(2, 'mentions COD-12'),
        pr(3, 'Closes COD-12')
      ])?.number
    ).toBe(3);
  });

  it('takes the latest when several close it, and none when none do', () => {
    expect(
      mergedPrFor('COD-12', [
        pr(1, 'closes COD-12', '2026-12-01T00:00:00Z'),
        pr(2, 'Closes COD-12', '2026-12-10T00:00:00Z')
      ])?.number
    ).toBe(2);
    expect(mergedPrFor('COD-12', [pr(1, 'nothing')])).toBeUndefined();
  });
});

describe('flyInputsOf and runningShas', () => {
  it('reads each app once, skips others and maps missing machines to null', () => {
    const apps = flyInputsOf(
      [
        {
          at: '2026-12-15T10:00:00Z',
          apps: [
            {
              app: 'cdwr-cms',
              machines: [{ state: 'started', sha: MERGE }],
              machinesAt: '2026-12-15T10:05:00Z'
            },
            { app: 'cdwr-cms-pr-4', machines: [] },
            { app: 'cdwr-cms-moon', machines: null },
            'junk'
          ]
        },
        { apps: [{ app: 'cdwr-cms', machines: [] }] },
        { apps: null }
      ],
      (name) => !name.includes('-pr-')
    );
    expect(apps).toEqual([
      {
        app: 'cdwr-cms',
        machines: [{ state: 'started', sha: MERGE }],
        readAt: '2026-12-15T10:05:00Z'
      },
      { app: 'cdwr-cms-moon', machines: null, readAt: '2026-12-15T10:00:00Z' }
    ]);
  });

  it('skips an app marked as a preview', () => {
    expect(
      flyInputsOf([
        {
          apps: [
            { app: 'cdwr-cms-pr-12-moon', preview: 12, machines: [] },
            { app: 'cdwr-cms-moon', machines: null }
          ]
        }
      ]).map((a) => a.app)
    ).toEqual(['cdwr-cms-moon']);
  });

  it('lists each running commit once', () => {
    expect(
      runningShas(
        [fly('a', MERGE), fly('b', MERGE.toUpperCase()), fly('c', null)],
        [deploy({ tag: `sha-${OLDER.slice(0, 7)}` }), deploy({ tag: 'latest' })]
      )
    ).toEqual([MERGE, OLDER.slice(0, 7)]);
  });
});
