import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const { calls } = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('../../services/database', () => ({
  resolveDatabaseUrl: vi.fn(async () => 'postgres://fake'),
  withDatabase: vi.fn((url: string, fn: (url: string) => unknown) => fn(url)),
  runCmsScript: vi.fn(
    async (
      _root: string,
      _script: string,
      _environment: string,
      _env: Record<string, string>
    ): Promise<{ stdout: string; stderr: string }> => ({
      stdout: '',
      stderr: ''
    })
  ),
  reported: (stdout: string, key: string) =>
    stdout.match(new RegExp(`^${key}=(.+)$`, 'm'))?.[1],
  redactReported: (output: string) => output
}));

vi.mock('../../services/fly', () => ({
  configAppName: vi.fn((_root: string, app: string) => `cdwr-${app}`),
  listAppNames: vi.fn(async (): Promise<string[]> => []),
  destroyApp: vi.fn(
    async (
      _app: string
    ): Promise<Array<{ cluster: string; error: string }>> => []
  ),
  pullRequestOf: vi.fn((name: string) => {
    const match = name.match(/-pr-(\d+)(?:-|$)/);
    return match ? Number(match[1]) : undefined;
  }),
  belongsTo: vi.fn(
    (name: string, environment: 'preview' | 'production') =>
      (environment === 'preview') === /-pr-\d+(?:-|$)/.test(name)
  ),
  listPreviewCmsApps: vi.fn(async () => ['cdwr-cms-pr-7', 'cdwr-cms-pr-9'])
}));

vi.mock('../../services/infisical', () => ({
  inspectInfisicalFolder: vi.fn(
    async (): Promise<Array<{ path: string; secrets: number }> | null> => null
  ),
  deleteInfisicalFolder: vi.fn(async () => true)
}));

vi.mock('../../services/umami', () => ({
  readUmamiProvisioning: vi.fn(async (): Promise<unknown> => ({
    status: 'ready',
    url: 'https://umami.test',
    apiKey: 'key'
  })),
  whoAmI: vi.fn(async (): Promise<unknown> => ({ id: 'admin' })),
  getWebsite: vi.fn(async (_conn: unknown, id: string): Promise<unknown> => ({
    id,
    name: 'n',
    domain: 'd',
    teamId: null
  })),
  getTeam: vi.fn(async (): Promise<unknown> => ({ id: 'team-1', name: 'n' })),
  listTeamWebsites: vi.fn(async (): Promise<Array<{ id: string }>> => []),
  deleteWebsite: vi.fn(async () => 'deleted'),
  deleteTeam: vi.fn(async () => 'deleted')
}));

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 3,
  name: 'Acme',
  slug: 'acme',
  status: 'active',
  deployment: 'acme',
  apiKey: 'the-key',
  statsWebsiteId: null,
  statsShareId: null,
  statsTeamId: null,
  domains: [],
  ...overrides
});

const site = (id: string) => ({
  id,
  name: id,
  domain: `${id}.test`,
  teamId: 'team-1'
});

const FOLDER = [
  { path: '/tenants/acme', secrets: 1 },
  { path: '/tenants/acme/apps', secrets: 2 }
];

const mocks = async () => ({
  database: await import('../../services/database'),
  fly: await import('../../services/fly'),
  infisical: await import('../../services/infisical'),
  umami: await import('../../services/umami')
});

type Mocks = Awaited<ReturnType<typeof mocks>>;

/** The listing and retire scripts, answered from the given rows and retire outcome */
const scripts = (
  m: Mocks,
  rows: unknown[],
  retired: unknown = { outcome: 'set' }
) =>
  vi
    .mocked(m.database.runCmsScript)
    .mockImplementation(async (_root, script) => ({
      stdout:
        script === 'list-tenant-deployments.ts'
          ? `TENANT_DEPLOYMENTS=${JSON.stringify(rows)}\n`
          : `TENANT_RETIRED=${JSON.stringify(retired)}\n`,
      stderr: ''
    }));

const run = async (argv: string[]) => {
  // `lastRows` is module state, so each run gets a fresh command module
  const command = (await import('./retire')).default;
  const ui = fakeUi([], false);
  const exit = await runCommand({
    name: 'tenant retire',
    command,
    argv,
    root: '/repo',
    env: {},
    prefs: memoryPrefs(),
    interactive: false,
    ui,
    history: () => undefined,
    stdout: () => undefined
  });
  return { exit, ui };
};

const production = (...rest: string[]) => [
  '--env',
  'production',
  '--tenant',
  'acme',
  '--yes',
  ...rest
];

const retireRuns = (m: Mocks) =>
  vi
    .mocked(m.database.runCmsScript)
    .mock.calls.filter(([, script]) => script === 'retire-tenant.ts');

describe('tenant retire', () => {
  let m: Mocks;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    calls.length = 0;
    m = await mocks();
    vi.mocked(m.fly.listAppNames).mockResolvedValue([]);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(null);
    vi.mocked(m.umami.listTeamWebsites).mockResolvedValue([]);
    vi.mocked(m.umami.readUmamiProvisioning).mockResolvedValue({
      status: 'ready',
      url: 'https://umami.test',
      apiKey: 'key',
      readApiKey: 'read'
    });
    vi.mocked(m.fly.destroyApp).mockReset();
    vi.mocked(m.fly.destroyApp).mockImplementation(async (app) => {
      calls.push(`destroy:${app}`);
      return [];
    });
    vi.mocked(m.infisical.deleteInfisicalFolder).mockImplementation(
      async () => {
        calls.push('folder');
        return true;
      }
    );
    vi.mocked(m.umami.deleteWebsite).mockImplementation(async (_c, id) => {
      calls.push(`website:${id}`);
      return 'deleted';
    });
    vi.mocked(m.umami.deleteTeam).mockImplementation(async (_c, id) => {
      calls.push(`team:${id}`);
      return 'deleted';
    });
    vi.mocked(m.database.runCmsScript).mockImplementation(
      async (_root, script) => {
        if (script === 'retire-tenant.ts') calls.push('script');
        return { stdout: '', stderr: '' };
      }
    );
  });

  /** Seed the script mock; it keeps recording the retire run in `calls` */
  const withRows = (rows: unknown[], retired?: unknown) => {
    scripts(m, rows, retired);
    const base = vi.mocked(m.database.runCmsScript).getMockImplementation()!;
    vi.mocked(m.database.runCmsScript).mockImplementation(
      async (root, script, environment, env, options) => {
        if (script === 'retire-tenant.ts') calls.push('script');
        return base(root, script, environment, env, options);
      }
    );
  };

  it('retires a production workspace in order: Fly, Infisical, Umami, script', async () => {
    withRows([row({ statsWebsiteId: 'site-1', statsTeamId: 'team-1' })]);
    vi.mocked(m.fly.listAppNames).mockResolvedValue([
      'cdwr-cms-acme',
      'cdwr-cms-acme-two',
      'cdwr-cms-pr-5-acme',
      'cdwr-headless-acme'
    ]);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);
    vi.mocked(m.umami.listTeamWebsites).mockResolvedValue([site('site-1')]);

    const { exit } = await run(production());

    expect(exit).toBe(EXIT.ok);
    expect(m.fly.destroyApp).toHaveBeenCalledTimes(2);
    expect(m.fly.destroyApp).toHaveBeenCalledWith('cdwr-cms-acme');
    expect(m.fly.destroyApp).toHaveBeenCalledWith('cdwr-headless-acme');
    expect(m.infisical.deleteInfisicalFolder).toHaveBeenCalledWith({
      environment: 'production',
      path: '/tenants/acme'
    });
    expect(calls).toEqual([
      'folder',
      'destroy:cdwr-cms-acme',
      'destroy:cdwr-headless-acme',
      'website:site-1',
      'team:team-1',
      'script'
    ]);
    const [run1] = retireRuns(m);
    expect(run1?.[3]).toMatchObject({
      RETIRE_DEPLOYMENT: 'acme',
      RETIRE_TENANT_ID: '3'
    });
  });

  it('changes nothing on a dry run', async () => {
    withRows([row({ statsWebsiteId: 'site-1', statsTeamId: 'team-1' })]);
    vi.mocked(m.fly.listAppNames).mockResolvedValue(['cdwr-cms-acme']);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);
    vi.mocked(m.umami.listTeamWebsites).mockResolvedValue([site('site-1')]);

    const { exit } = await run(production('--dry-run'));

    expect(exit).toBe(EXIT.ok);
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
    expect(m.umami.deleteWebsite).not.toHaveBeenCalled();
    expect(m.umami.deleteTeam).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(0);
  });

  it('touches no Fly apps in development', async () => {
    withRows([row()]);
    vi.mocked(m.fly.listAppNames).mockResolvedValue(['cdwr-cms-acme']);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);

    const { exit } = await run([
      '--env',
      'development',
      '--tenant',
      'acme',
      '--yes'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(m.fly.listAppNames).not.toHaveBeenCalled();
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(m.infisical.deleteInfisicalFolder).toHaveBeenCalledTimes(1);
    expect(retireRuns(m)).toHaveLength(1);
  });

  describe('preview', () => {
    const preview = [
      '--env',
      'preview',
      '--preview-app',
      'cdwr-cms-pr-7',
      '--tenant',
      'acme',
      '--yes'
    ];

    it('destroys only its own pull request and keeps a folder others use', async () => {
      withRows([row()]);
      vi.mocked(m.fly.listAppNames).mockResolvedValue([
        'cdwr-cms-pr-7-acme',
        'cdwr-cms-pr-9-acme',
        'cdwr-cms-acme'
      ]);
      vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);

      const { exit } = await run(preview);

      expect(exit).toBe(EXIT.ok);
      expect(m.fly.destroyApp).toHaveBeenCalledTimes(1);
      expect(m.fly.destroyApp).toHaveBeenCalledWith('cdwr-cms-pr-7-acme');
      expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
      expect(retireRuns(m)).toHaveLength(1);
    });

    it('deletes the folder when no other pull request uses it', async () => {
      withRows([row()]);
      vi.mocked(m.fly.listAppNames).mockResolvedValue(['cdwr-cms-pr-7-acme']);
      vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);

      const { exit } = await run(preview);

      expect(exit).toBe(EXIT.ok);
      expect(m.fly.destroyApp).toHaveBeenCalledWith('cdwr-cms-pr-7-acme');
      expect(m.infisical.deleteInfisicalFolder).toHaveBeenCalledTimes(1);
    });

    it('keeps the folder when another pull request deployed it since the plan', async () => {
      withRows([row()]);
      vi.mocked(m.fly.listAppNames)
        .mockResolvedValueOnce(['cdwr-cms-pr-7-acme'])
        .mockResolvedValue(['cdwr-cms-pr-7-acme', 'cdwr-cms-pr-9-acme']);
      vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);

      const { exit } = await run(preview);

      expect(exit).not.toBe(EXIT.ok);
      expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
      expect(m.fly.destroyApp).not.toHaveBeenCalled();
      expect(retireRuns(m)).toHaveLength(0);
    });
  });

  it('only clears the name when there is nothing else (demo-like)', async () => {
    withRows([row()]);

    const { exit } = await run(production());

    expect(exit).toBe(EXIT.ok);
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
    expect(m.umami.readUmamiProvisioning).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(1);
  });

  it('does nothing on a rerun of an already retired workspace', async () => {
    withRows([row({ deployment: null })]);

    const { exit } = await run(production());

    expect(exit).toBe(EXIT.ok);
    expect(m.fly.listAppNames).not.toHaveBeenCalled();
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(m.infisical.inspectInfisicalFolder).not.toHaveBeenCalled();
    expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(0);
  });

  it('stops at a failed destroy and keeps the deployment name', async () => {
    withRows([row()]);
    vi.mocked(m.fly.listAppNames).mockResolvedValue(['cdwr-cms-acme']);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);
    vi.mocked(m.fly.destroyApp).mockRejectedValue(new Error('fly down'));

    const { exit } = await run(production());

    expect(exit).not.toBe(EXIT.ok);
    // The folder goes first, so no deploy brings the app back
    expect(m.infisical.deleteInfisicalFolder).toHaveBeenCalledTimes(1);
    expect(retireRuns(m)).toHaveLength(0);
  });

  it('fails the plan when Umami is unconfigured and a website is recorded', async () => {
    withRows([row({ statsWebsiteId: 'site-1' })]);
    vi.mocked(m.fly.listAppNames).mockResolvedValue(['cdwr-cms-acme']);
    vi.mocked(m.infisical.inspectInfisicalFolder).mockResolvedValue(FOLDER);
    vi.mocked(m.umami.readUmamiProvisioning).mockResolvedValue({
      status: 'unconfigured',
      missing: ['UMAMI_URL']
    });

    const { exit } = await run(production());

    expect(exit).not.toBe(EXIT.ok);
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
    expect(m.umami.deleteWebsite).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(0);
  });

  it('keeps a team that holds another website', async () => {
    withRows([row({ statsWebsiteId: 'site-1', statsTeamId: 'team-1' })]);
    vi.mocked(m.umami.listTeamWebsites).mockResolvedValue([
      site('site-1'),
      site('site-2')
    ]);

    const { exit } = await run(production());

    expect(exit).toBe(EXIT.ok);
    expect(m.umami.deleteWebsite).toHaveBeenCalledTimes(1);
    expect(m.umami.deleteTeam).not.toHaveBeenCalled();
  });

  it('clears the id of a website Umami no longer has, as a rerun after its delete', async () => {
    withRows([row({ statsWebsiteId: 'site-1' })]);
    vi.mocked(m.umami.getWebsite).mockResolvedValue(null);

    const { exit } = await run(production());

    expect(exit).toBe(EXIT.ok);
    expect(m.umami.deleteWebsite).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(1);
  });

  it('fails the plan when Umami refuses the key, keeping the ids', async () => {
    withRows([row({ statsWebsiteId: 'site-1' })]);
    vi.mocked(m.umami.whoAmI).mockRejectedValue(
      new Error('Umami refused the identity lookup: 401')
    );

    const { exit } = await run(production());

    expect(exit).not.toBe(EXIT.ok);
    expect(m.fly.destroyApp).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(0);
  });

  it('fails when the script reports a conflict', async () => {
    withRows([row()], { outcome: 'conflict', current: 'other' });

    const { exit } = await run(production());

    expect(exit).not.toBe(EXIT.ok);
    expect(retireRuns(m)).toHaveLength(1);
  });

  it('stops without deleting when the folder changed since the plan', async () => {
    withRows([row()]);
    vi.mocked(m.infisical.inspectInfisicalFolder)
      .mockResolvedValueOnce(FOLDER)
      .mockResolvedValueOnce([FOLDER[0]!, { ...FOLDER[1]!, secrets: 9 }]);

    const { exit } = await run(production());

    expect(exit).not.toBe(EXIT.ok);
    expect(m.infisical.deleteInfisicalFolder).not.toHaveBeenCalled();
    expect(retireRuns(m)).toHaveLength(0);
  });
});
