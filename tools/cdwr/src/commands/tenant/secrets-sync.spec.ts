import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

const deploy = vi.fn().mockResolvedValue(undefined);
const show = vi.fn().mockResolvedValue({ env: { E: '1' } });

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

vi.mock('../../services/fly', () => ({
  fly: vi.fn(() => ({
    config: { show },
    secrets: { deploy }
  })),
  flyAppName: vi.fn(
    (_root: string, app: string, tenant: string) => `cdwr-${app}-${tenant}`
  ),
  listPreviewCmsApps: vi.fn().mockResolvedValue(['cdwr-cms-pr-12']),
  pullRequestOf: (name: string) => Number(/-pr-(\d+)/.exec(name)?.[1]),
  secretDigests: vi.fn(),
  stageSecrets: vi.fn().mockResolvedValue(undefined),
  startMachines: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../../services/github', () => ({
  currentPullRequest: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../../services/tenancy', () => ({
  deployments: vi.fn(),
  tenancyConfig: vi.fn(() => ({}))
}));

const acmeCms = {
  tenant: 'acme',
  secrets: { A: 'new', B: 'same' },
  env: { E: '1' }
};

async function arrange(
  map: Record<string, Array<Record<string, unknown>>> = {
    cms: [{}, acmeCms],
    headless: []
  },
  // Fly's digests are keyed: sync reads only their names
  digests: Record<string, string> = {
    B: 'd1',
    OLD: 'd2',
    DATABASE_URL: 'd3'
  }
) {
  const { deployments } = await import('../../services/tenancy');
  const { secretDigests, stageSecrets, startMachines } =
    await import('../../services/fly');
  vi.mocked(deployments).mockResolvedValue({
    deployments: map,
    skipped: []
  } as unknown as Awaited<ReturnType<typeof deployments>>);
  vi.mocked(secretDigests).mockResolvedValue(digests);
  vi.mocked(stageSecrets).mockClear();
  vi.mocked(startMachines).mockClear();
  deploy.mockClear();
  return {
    stageSecrets: vi.mocked(stageSecrets),
    startMachines: vi.mocked(startMachines)
  };
}

async function run(argv: string[]) {
  const command = (await import('./secrets-sync')).default;
  const stdout: string[] = [];
  const exit = await runCommand({
    name: 'tenant secrets-sync',
    command,
    argv,
    root: '/repo',
    env: {},
    prefs: memoryPrefs(),
    interactive: false,
    ui: fakeUi([], false),
    history: () => undefined,
    stdout: (t) => stdout.push(t)
  });
  return { exit, stdout, out: JSON.parse(stdout[0] ?? 'null') };
}

describe('tenant secrets-sync', () => {
  it('shows an env key that needs a deploy even with nothing to write', async () => {
    const { stageSecrets } = await arrange(
      { cms: [{}, { ...acmeCms, secrets: {}, env: { E: '2' } }], headless: [] },
      {}
    );

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.nothing).toBeUndefined();
    expect(out.plan.json.apps[0].entries).toEqual([
      { name: 'E', kind: 'needs a deploy' }
    ]);
    expect(stageSecrets).not.toHaveBeenCalled();
  });

  it('lists names and kinds in a dry run, never a value', async () => {
    const { stageSecrets } = await arrange();

    const { exit, stdout, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--dry-run',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.plan.json.apps).toEqual([
      {
        tenant: 'acme',
        app: 'cms',
        flyApp: 'cdwr-cms-acme',
        entries: [
          { name: 'A', kind: 'added' },
          { name: 'B', kind: 'set' },
          { name: 'OLD', kind: 'prune-skipped' }
        ]
      }
    ]);
    expect(out.plan.notes).toContain(
      "Fly's digests can't tell whether a value differs, so every folder secret is pushed and each app that is written restarts once, even when nothing changed."
    );
    const text = stdout.join('');
    expect(text).not.toContain('DATABASE_URL');
    expect(text).not.toContain('"new"');
    expect(text).not.toContain('same');
    expect(stageSecrets).not.toHaveBeenCalled();
  });

  it('stages and applies every folder secret and pruned names', async () => {
    const { stageSecrets, startMachines } = await arrange();

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--prune',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(stageSecrets).toHaveBeenCalledWith(
      'cdwr-cms-acme',
      { A: 'new', B: 'same' },
      ['OLD']
    );
    expect(startMachines).toHaveBeenCalledWith('cdwr-cms-acme');
    expect(startMachines.mock.invocationCallOrder[0]).toBeLessThan(
      stageSecrets.mock.invocationCallOrder[0] as number
    );
    expect(deploy).toHaveBeenCalledWith('cdwr-cms-acme');
    expect(out.result).toEqual({ synced: ['cdwr-cms-acme'] });
  });

  it('stages only the chosen names with --name', async () => {
    const { stageSecrets } = await arrange();

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--name',
      'B',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(stageSecrets).toHaveBeenCalledTimes(1);
    expect(stageSecrets).toHaveBeenCalledWith(
      'cdwr-cms-acme',
      { B: 'same' },
      []
    );
    expect(deploy).toHaveBeenCalledWith('cdwr-cms-acme');
    expect(out.result).toEqual({ synced: ['cdwr-cms-acme'] });
  });

  it('keeps pruned names out of the write without --prune', async () => {
    const { stageSecrets } = await arrange();

    await run(['--env', 'production', '--tenant', 'acme', '--yes', '--json']);

    expect(stageSecrets).toHaveBeenCalledWith(
      'cdwr-cms-acme',
      { A: 'new', B: 'same' },
      []
    );
  });

  it('lists only the chosen names with --name', async () => {
    const { stageSecrets } = await arrange();

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--name',
      'A',
      '--dry-run',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.plan.json.apps[0].entries).toEqual([
      { name: 'A', kind: 'added' }
    ]);
    expect(out.plan.json.names).toEqual(['A']);
    expect(stageSecrets).not.toHaveBeenCalled();
  });

  it('notes an app whose folder lacks a chosen name', async () => {
    await arrange({
      cms: [acmeCms, { tenant: 'beta', secrets: { B: 'b' }, env: {} }],
      headless: []
    });

    const { exit, out } = await run([
      '--env',
      'production',
      '--all',
      '--name',
      'A',
      '--dry-run',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.plan.notes).toContain('cdwr-cms-beta: not in its folder: A');
  });

  it('refuses a name no chosen folder holds', async () => {
    const { stageSecrets } = await arrange();

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--name',
      'NOPE',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.usage);
    expect(out.error.message).toBe('Not in any chosen folder: NOPE');
    expect(stageSecrets).not.toHaveBeenCalled();
  });

  it('refuses --prune together with --name', async () => {
    await arrange();

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--name',
      'A',
      '--prune',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.usage);
    expect(out.error.message).toContain('--name');
  });

  it('needs a pull request on preview', async () => {
    await arrange();

    const { exit, out } = await run([
      '--env',
      'preview',
      '--tenant',
      'acme',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.usage);
    expect(out.error.message).toBe('Preview needs a pull request');
  });

  it('syncs a preview with its pull request', async () => {
    const { stageSecrets } = await arrange();

    const { exit } = await run([
      '--env',
      'preview',
      '--pull-request',
      '12',
      '--tenant',
      'acme',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(stageSecrets).toHaveBeenCalledTimes(1);
  });

  it('plans every tenant with --all', async () => {
    await arrange({
      cms: [{}, acmeCms, { ...acmeCms, tenant: 'beta' }],
      headless: []
    });

    const { exit, out } = await run([
      '--env',
      'production',
      '--all',
      '--dry-run',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.plan.json.apps.map((a: { flyApp: string }) => a.flyApp)).toEqual(
      ['cdwr-cms-acme', 'cdwr-cms-beta']
    );
    expect(out.plan.target.name).toBe('acme,beta');
  });

  it('does nothing when the folder has nothing to push', async () => {
    const { stageSecrets } = await arrange(
      { cms: [{}, { ...acmeCms, secrets: {} }], headless: [] },
      { DATABASE_URL: 'd3' }
    );

    const { exit, out } = await run([
      '--env',
      'production',
      '--tenant',
      'acme',
      '--yes',
      '--json'
    ]);

    expect(exit).toBe(EXIT.ok);
    expect(out.nothing).toBe('Nothing to push');
    expect(stageSecrets).not.toHaveBeenCalled();
    expect(deploy).not.toHaveBeenCalled();
  });
});
