import {
  type Probed,
  appsOnSha,
  healthResult,
  parseSeen,
  probeTwice,
  releasesFor,
  runsSha,
  sentryResult
} from './deploy-health.logic';
import {
  type HealthInput,
  type MachineInput,
  failed,
  ok
} from './platform.logic';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

const machine = (sha?: string): MachineInput => ({
  id: 'm',
  state: 'started',
  region: 'arn',
  config: sha ? { env: { GIT_SHA: sha } } : {}
});

const up: HealthInput = { ok: true, status: 200, ms: 5 };
const down: HealthInput = { ok: false, status: 503, ms: 5 };
const dead: HealthInput = { ok: false, status: null, ms: 5, error: 'timeout' };

describe('runsSha', () => {
  it.each([
    [SHA, SHA, true],
    ['abcdef1', SHA, true],
    [SHA, 'abcdef1', true],
    [SHA.toUpperCase(), 'abcdef1', true],
    ['abcdef2', SHA, false],
    [undefined, SHA, false],
    ['', SHA, false],
    ['abc', 'abc', false],
    ['nothex1', 'nothex1', false]
  ])('%s vs %s is %s', (machineSha, sha, expected) => {
    expect(runsSha(machineSha, sha)).toBe(expected);
  });
});

describe('appsOnSha', () => {
  it('lists the apps with a machine on the sha', () => {
    expect(
      appsOnSha(
        [
          { name: 'a', machines: ok([machine('1111111'), machine(SHA)]) },
          { name: 'b', machines: ok([machine('1111111')]) },
          { name: 'c', machines: ok([]) }
        ],
        'abcdef1'
      )
    ).toEqual({ ok: true, apps: ['a'] });
  });

  it('probes the apps on the sha when another app was not read', () => {
    expect(
      appsOnSha(
        [
          { name: 'a', machines: ok([machine(SHA)]) },
          { name: 'b', machines: failed('boom') }
        ],
        SHA
      )
    ).toEqual({ ok: true, apps: ['a'], unread: ['b'] });
  });

  it('reads only the started machines when an app has any', () => {
    const stopped = { ...machine(SHA), state: 'stopped' };
    expect(
      appsOnSha(
        [
          { name: 'a', machines: ok([stopped, machine('1111111')]) },
          { name: 'b', machines: ok([stopped]) }
        ],
        SHA
      )
    ).toEqual({ ok: true, apps: ['b'] });
  });

  it('is not ok when no app is on the sha and one was not read', () => {
    const result = appsOnSha(
      [
        { name: 'a', machines: ok([machine('1111111')]) },
        { name: 'b', machines: failed('boom') }
      ],
      SHA
    );
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain('b');
  });
});

describe('probeTwice', () => {
  const apps = [
    { name: 'a', path: '/a' },
    { name: 'b', path: '/b' }
  ];

  const run = async (answers: Record<string, HealthInput[]>) => {
    const sleeps: number[] = [];
    const calls: string[] = [];
    const result = await probeTwice(
      apps,
      async (app) => {
        calls.push(app);
        return (answers[app] as HealthInput[]).shift() as HealthInput;
      },
      async (ms) => {
        sleeps.push(ms);
      }
    );
    return { result, sleeps, calls };
  };

  it('does not sleep when everything passes', async () => {
    const { result, sleeps, calls } = await run({ a: [up], b: [up] });
    expect(sleeps).toEqual([]);
    expect(calls).toEqual(['a', 'b']);
    expect(result.every((r) => r.second === null)).toBe(true);
  });

  it('probes a failed app again and accepts a pass', async () => {
    const { result, sleeps } = await run({ a: [down, up], b: [up] });
    expect(sleeps).toEqual([60_000]);
    expect(result[0]?.second).toEqual(up);
    expect(result[1]?.second).toBeNull();
  });

  it('keeps both failures', async () => {
    const { result } = await run({ a: [down, dead], b: [up] });
    expect(result[0]).toMatchObject({ first: down, second: dead });
  });

  it('sleeps once for several failures', async () => {
    const { sleeps, calls } = await run({ a: [down, down], b: [dead, up] });
    expect(sleeps).toEqual([60_000]);
    expect(calls).toHaveLength(4);
  });

  it('probes a 2xx that is not 200 again', async () => {
    const { sleeps } = await run({
      a: [{ ok: true, status: 204, ms: 5 }, up],
      b: [up]
    });
    expect(sleeps).toEqual([60_000]);
  });

  it('uses the given gap', async () => {
    const sleeps: number[] = [];
    await probeTwice(
      [{ name: 'a', path: '/' }],
      async () => down,
      async (ms) => {
        sleeps.push(ms);
      },
      5
    );
    expect(sleeps).toEqual([5]);
  });
});

describe('healthResult', () => {
  const on = { ok: true as const, apps: ['a', 'b'] };
  const probed = (
    ...rows: [string, HealthInput, HealthInput | null][]
  ): Probed[] =>
    rows.map(([app, first, second]) => ({ app, path: '/', first, second }));

  it('is unread when the apps on the sha were not decided', () => {
    expect(
      healthResult(SHA, { ok: false, reason: 'machines not read: b' }, [])
    ).toMatchObject({
      state: 'unread',
      reason: 'machines not read: b',
      apps: [],
      failed: []
    });
  });

  it('is superseded when no app runs the sha', () => {
    expect(healthResult(SHA, { ok: true, apps: [] }, [])).toMatchObject({
      state: 'superseded',
      failed: []
    });
  });

  it('is ok when every app answered', () => {
    expect(
      healthResult(SHA, on, probed(['a', up, null], ['b', down, up]))
    ).toEqual({
      check: 'health',
      sha: SHA,
      state: 'ok',
      apps: [
        { name: 'a', ok: true, status: 200 },
        { name: 'b', ok: true, status: 200 }
      ],
      failed: [],
      reason: null
    });
  });

  it('is failed with the apps that failed both probes, from the last probe', () => {
    const result = healthResult(
      SHA,
      on,
      probed(['a', up, null], ['b', down, dead])
    );
    expect(result.state).toBe('failed');
    expect(result.failed).toEqual(['b']);
    expect(result.apps[1]).toEqual({
      name: 'b',
      ok: false,
      status: null,
      error: 'timeout'
    });
  });

  it('fails an app that answered 2xx but not 200 twice', () => {
    const noContent: HealthInput = { ok: true, status: 204, ms: 5 };
    const result = healthResult(
      SHA,
      on,
      probed(['a', up, null], ['b', noContent, noContent])
    );
    expect(result.state).toBe('failed');
    expect(result.apps[1]).toEqual({ name: 'b', ok: false, status: 204 });
  });

  it('is unread when every app passed but another was not read', () => {
    expect(
      healthResult(
        SHA,
        { ok: true, apps: ['a'], unread: ['c'] },
        probed(['a', up, null])
      )
    ).toMatchObject({ state: 'unread', reason: 'machines not read: c' });
  });

  it('is failed when an app failed, though another was not read', () => {
    expect(
      healthResult(
        SHA,
        { ok: true, apps: ['a'], unread: ['c'] },
        probed(['a', down, down])
      )
    ).toMatchObject({ state: 'failed', failed: ['a'], reason: null });
  });
});

describe('releasesFor', () => {
  it('keeps the versions ending in +sha7', () => {
    expect(
      releasesFor(
        [
          'cms@1.2.3+abcdef1',
          'cms@1.2.2+1111111',
          'abcdef1',
          'cms@1.2.3+abcdef12'
        ],
        SHA
      )
    ).toEqual(['cms@1.2.3+abcdef1']);
  });
});

describe('parseSeen', () => {
  it.each([
    [undefined, []],
    ['', []],
    ['CMS-1, CMS-2 ,,', ['CMS-1', 'CMS-2']],
    ['cms-1;rm -rf', []],
    ['CMS-1,-bad,has space,<b>', ['CMS-1']],
    [`A${'B'.repeat(41)}`, []]
  ])('%j gives %j', (text, expected) => {
    expect(parseSeen(text)).toEqual(expected);
  });
});

describe('sentryResult', () => {
  it('marks the issues not seen as new and never carries a title', () => {
    const issues = [
      { key: 'CMS-1', level: 'error', release: 'r', url: 'u1' },
      { key: 'CMS-2', level: 'fatal', release: 'r', url: 'u2' }
    ];
    const result = sentryResult(SHA, 'ok', {
      releases: ['r'],
      issues,
      seen: ['CMS-1']
    });
    expect(result.new).toEqual([issues[1]]);
    expect(result.reason).toBeNull();
    expect(JSON.stringify(result)).not.toContain('title');
  });

  it('is empty for an unread state', () => {
    expect(sentryResult(SHA, 'unread', { reason: 'x' })).toMatchObject({
      state: 'unread',
      releases: [],
      issues: [],
      new: [],
      reason: 'x'
    });
  });
});
