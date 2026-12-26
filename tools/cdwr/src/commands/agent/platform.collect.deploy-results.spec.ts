import { readFileSync } from 'node:fs';

import { createZip } from '@codeware/shared/util/pure';

import { readDeployResults } from './platform.collect';

const flyMock = vi.hoisted(() => ({
  status: vi.fn(),
  certs: { list: vi.fn() }
}));

vi.mock('../../services/fly', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/fly')>()),
  fly: () => flyMock
}));

const RUN_ID = 51864122801;
const RUN_SHA = 'c'.repeat(40);
const OLD_SHA = 'b'.repeat(40);
const env = { PLATFORM_GITHUB_TOKEN: 'ghs_secret' };
const none = () => false;

const fixtureJson = readFileSync(
  new URL('./__fixtures__/deploy-run-51864122801.json', import.meta.url),
  'utf8'
);
const zipOf = (json: string) =>
  createZip({ 'fly-projects.json': json }) as Uint8Array<ArrayBuffer>;

type Run = { id: number; event?: string; attempt?: number };

describe('readDeployResults', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let runs: Run[];
  /** Artifact listing per run id; a run not in here has none */
  let artifacts: Record<number, number>;
  /** The zip per artifact id, or a status to answer instead */
  let zips: Record<number, Uint8Array<ArrayBuffer> | number>;
  let health: number;

  const urls = () => fetchMock.mock.calls.map(([url]) => String(url));

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    flyMock.status.mockReset().mockResolvedValue({
      machines: [
        {
          id: 'm',
          state: 'started',
          region: 'arn',
          config: { env: { GIT_SHA: OLD_SHA } }
        }
      ]
    });
    runs = [{ id: RUN_ID }];
    artifacts = { [RUN_ID]: 900 };
    zips = { 900: zipOf(fixtureJson) };
    health = 200;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/actions/workflows/fly-deployment.yml/runs')) {
        return Response.json({
          workflow_runs: runs.map((r) => ({
            id: r.id,
            run_attempt: r.attempt ?? 1,
            head_sha: RUN_SHA,
            event: r.event ?? 'push'
          }))
        });
      }
      const listing = /\/actions\/runs\/(\d+)\/artifacts/.exec(url);
      if (listing) {
        const id = Number(listing[1]);
        const artifact = artifacts[id];
        return Response.json({
          artifacts:
            artifact === undefined
              ? []
              : [
                  {
                    id: artifact,
                    name: `fly-deployed-projects-${id}`,
                    expired: false,
                    created_at: '2026-12-26T09:00:00Z'
                  }
                ]
        });
      }
      const download = /\/actions\/artifacts\/(\d+)\/zip/.exec(url);
      if (download) {
        return new Response(null, {
          status: 302,
          headers: { location: `https://blob.example/zip/${download[1]}` }
        });
      }
      const blob = /^https:\/\/blob\.example\/zip\/(\d+)/.exec(url);
      if (blob) {
        const zip = zips[Number(blob[1])];
        return typeof zip === 'number'
          ? new Response(null, { status: zip })
          : new Response(zip);
      }
      return new Response(null, { status: health });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fails without a token, since the artifact download needs one', async () => {
    const read = await readDeployResults({}, '/none', none);
    expect(read).toEqual({
      ok: false,
      reason: 'no GitHub token for the deploy artifacts'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('records the run of the fixture, the failed app still serving its older release', async () => {
    const read = await readDeployResults(env, '/none', none);
    if (!read.ok) throw new Error(read.reason);
    expect(read.value).toHaveLength(7);
    expect(read.value.filter((r) => r.outcome === 'deployed')).toHaveLength(6);
    expect(read.value.find((r) => r.outcome === 'failed')).toMatchObject({
      run_id: RUN_ID,
      run_attempt: 1,
      name: 'cms (ks-vininfo)',
      app: 'cdwr-cms-ks-vininfo',
      failure_class: 'transient',
      still_serving: true
    });
    expect(flyMock.status).toHaveBeenCalledWith({
      app: 'cdwr-cms-ks-vininfo'
    });
  });

  it('sends the token to GitHub only, never to the blob storage it redirects to', async () => {
    await readDeployResults(env, '/none', none);
    for (const [input, init] of fetchMock.mock.calls) {
      const headers = JSON.stringify(init?.headers ?? {});
      expect(headers.includes('ghs_secret')).toBe(
        String(input).startsWith('https://api.github.com/')
      );
    }
    expect(urls().some((u) => u.startsWith('https://blob.example/'))).toBe(
      true
    );
  });

  it('says not serving when the app answers badly or already runs the commit', async () => {
    health = 502;
    const bad = await readDeployResults(env, '/none', none);
    expect(
      bad.ok && bad.value.find((r) => r.outcome === 'failed')
    ).toMatchObject({ still_serving: false });
    health = 200;
    flyMock.status.mockResolvedValue({
      machines: [
        {
          id: 'm',
          state: 'started',
          region: 'arn',
          config: { env: { GIT_SHA: RUN_SHA } }
        }
      ]
    });
    const same = await readDeployResults(env, '/none', none);
    expect(
      same.ok && same.value.find((r) => r.outcome === 'failed')
    ).toMatchObject({ still_serving: false });
  });

  it('leaves still_serving null when the app is not on Fly or fly fails', async () => {
    flyMock.status.mockResolvedValue(null);
    const gone = await readDeployResults(env, '/none', none);
    expect(
      gone.ok && gone.value.find((r) => r.outcome === 'failed')
    ).toMatchObject({ still_serving: null });
    flyMock.status.mockRejectedValue(new Error('fly down'));
    const down = await readDeployResults(env, '/none', none);
    expect(
      down.ok && down.value.find((r) => r.outcome === 'failed')
    ).toMatchObject({ still_serving: null });
  });

  it('sends no request to the app when it should not probe', async () => {
    const read = await readDeployResults(env, '/none', none, { probe: false });
    expect(
      read.ok && read.value.find((r) => r.outcome === 'failed')
    ).toMatchObject({ still_serving: null });
    expect(urls().some((u) => u.includes('.fly.dev'))).toBe(false);
  });

  it('downloads nothing for a run that is already stored', async () => {
    const stored = vi.fn(
      (id: number, attempt: number) => id === RUN_ID && attempt === 1
    );
    const read = await readDeployResults(env, '/none', stored);
    expect(read).toEqual({ ok: true, value: [] });
    expect(urls().some((u) => u.includes('/artifacts'))).toBe(false);
  });

  it('reads a later attempt of a stored run, and only push and manual runs, the newest five', async () => {
    runs = [
      { id: 1, event: 'schedule' },
      { id: 2, attempt: 2 },
      { id: 3, event: 'workflow_dispatch' },
      { id: 4 },
      { id: 5 },
      { id: 6 },
      { id: 7 }
    ];
    artifacts = {};
    const stored = (id: number, attempt: number) => id === 2 && attempt === 1;
    await readDeployResults(env, '/none', stored);
    const asked = urls()
      .map((u) => /\/actions\/runs\/(\d+)\/artifacts/.exec(u)?.[1])
      .filter(Boolean);
    expect(asked).toEqual(['2', '3', '4', '5', '6']);
  });

  it('reaches past the newest five once they are stored', async () => {
    runs = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id }));
    artifacts = {};
    await readDeployResults(env, '/none', (id) => id <= 5);
    const asked = urls()
      .map((u) => /\/actions\/runs\/(\d+)\/artifacts/.exec(u)?.[1])
      .filter(Boolean);
    expect(asked).toEqual(['6', '7']);
  });

  it('records nothing for a manual dispatch to preview', async () => {
    zips = {
      900: zipOf(
        JSON.stringify([
          {
            action: 'deploy',
            app: 'cdwr-cms-pr-12',
            name: 'cms',
            projectName: 'cms'
          },
          {
            action: 'failed',
            appOrProject: 'cms (moon)',
            error: 'boom',
            app: 'cdwr-cms-pr-12-moon'
          }
        ])
      )
    };
    runs = [{ id: RUN_ID, event: 'workflow_dispatch' }];
    expect(await readDeployResults(env, '/none', none)).toEqual({
      ok: true,
      value: []
    });
    expect(flyMock.status).not.toHaveBeenCalled();
  });

  it('skips a run that uploaded no artifact, without failing the read', async () => {
    artifacts = {};
    expect(await readDeployResults(env, '/none', none)).toEqual({
      ok: true,
      value: []
    });
  });

  it('skips only the run whose download failed', async () => {
    runs = [{ id: 1 }, { id: RUN_ID }];
    artifacts = { 1: 901, [RUN_ID]: 900 };
    zips = { 901: 500, 900: zipOf(fixtureJson) };
    const read = await readDeployResults(env, '/none', none);
    if (!read.ok) throw new Error(read.reason);
    expect(new Set(read.value.map((r) => r.run_id))).toEqual(new Set([RUN_ID]));
  });

  it('skips a run whose artifact is no zip or holds no deploy list', async () => {
    runs = [{ id: 1 }, { id: 2 }, { id: RUN_ID }];
    artifacts = { 1: 901, 2: 902, [RUN_ID]: 900 };
    zips = {
      901: new Uint8Array(40) as Uint8Array<ArrayBuffer>,
      902: createZip({ 'other.json': '[]' }) as Uint8Array<ArrayBuffer>,
      900: zipOf(fixtureJson)
    };
    const read = await readDeployResults(env, '/none', none);
    if (!read.ok) throw new Error(read.reason);
    expect(new Set(read.value.map((r) => r.run_id))).toEqual(new Set([RUN_ID]));
  });

  it('fails the read when every run failed', async () => {
    zips = { 900: 500 };
    const read = await readDeployResults(env, '/none', none);
    expect(read.ok).toBe(false);
  });

  it('fails the read when GitHub refuses the run list', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
    expect(await readDeployResults(env, '/none', none)).toEqual({
      ok: false,
      reason: 'GitHub answered 403'
    });
  });

  it('starts no new run once the budget is spent', async () => {
    runs = [{ id: 1 }, { id: 2 }];
    artifacts = { 1: 900, 2: 900 };
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    // The first run takes a long time
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes('/runs/1/artifacts')) now += 1000;
      return original ? original(input, init) : new Response(null);
    });
    const read = await readDeployResults(env, '/none', none, {
      budgetMs: 500
    });
    if (!read.ok) throw new Error(read.reason);
    expect(new Set(read.value.map((r) => r.run_id))).toEqual(new Set([1]));
    expect(urls().some((u) => u.includes('/runs/2/artifacts'))).toBe(false);
  });
});
