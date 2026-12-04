import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const machinesOf = vi.fn();
const releasesOf = vi.fn();
const deployImage = vi.fn();

vi.mock('../../services/fly', () => ({
  fly: () => ({
    apps: {
      list: async () => [
        {
          name: 'cdwr-cms',
          status: 'deployed',
          organization: { slug: 'codeware' }
        }
      ]
    }
  }),
  machinesOf: (...a: unknown[]) => machinesOf(...a),
  releasesOf: (...a: unknown[]) => releasesOf(...a),
  deployImage: (...a: unknown[]) => deployImage(...a),
  pullRequestOf: (name: string) => {
    const match = name.match(/-pr-(\d+)/);
    return match ? Number(match[1]) : undefined;
  }
}));

const machine = {
  id: 'm1',
  state: 'started',
  imageRef: {
    registry: 'registry.fly.io',
    repository: 'cdwr-cms',
    tag: 'deployment-2',
    digest: 'sha256:x'
  },
  config: { env: { GIT_SHA: 'abcdef1' } }
};

const release = (version: number, tag: string) => ({
  Version: version,
  Status: 'complete',
  ImageRef: `registry.fly.io/cdwr-cms:${tag}`
});

const runRollback = (argv: string[], stdout: string[] = []) =>
  import('./rollback').then(({ default: command }) =>
    runCommand({
      name: 'fly rollback',
      command,
      argv,
      root: '/repo',
      env: {},
      prefs: memoryPrefs(),
      interactive: false,
      ui: fakeUi([], false),
      history: () => undefined,
      stdout: (t) => stdout.push(t)
    })
  );

describe('fly rollback', () => {
  beforeEach(() => {
    machinesOf.mockReset();
    releasesOf.mockReset();
    deployImage.mockReset();
    machinesOf.mockResolvedValue([machine]);
  });

  it('plans the previous image', async () => {
    releasesOf.mockResolvedValue([
      release(3, 'deployment-2'),
      release(2, 'deployment-2'),
      release(1, 'deployment-1')
    ]);
    const stdout: string[] = [];

    const exit = await runRollback(['cdwr-cms', '--dry-run', '--json'], stdout);

    expect(exit).toBe(EXIT.ok);
    expect(deployImage).not.toHaveBeenCalled();
    const json = JSON.parse(stdout.join(''));
    expect(JSON.stringify(json)).toContain(
      'registry.fly.io/cdwr-cms:deployment-1'
    );
  });

  it('fails when there is no earlier release', async () => {
    releasesOf.mockResolvedValue([release(1, 'deployment-2')]);

    const exit = await runRollback(['cdwr-cms', '--yes']);

    expect(exit).toBe(EXIT.failed);
    expect(deployImage).not.toHaveBeenCalled();
  });

  it('deploys the previous image with an empty GIT_SHA', async () => {
    releasesOf.mockResolvedValue([
      release(2, 'deployment-2'),
      release(1, 'deployment-1')
    ]);
    deployImage.mockResolvedValue(undefined);

    const exit = await runRollback(['cdwr-cms', '--yes']);

    expect(exit).toBe(EXIT.ok);
    expect(deployImage).toHaveBeenCalledWith(
      'cdwr-cms',
      'registry.fly.io/cdwr-cms:deployment-1',
      {
        GIT_SHA: '',
        ROLLED_BACK_FROM: 'registry.fly.io/cdwr-cms:deployment-2'
      }
    );
  });

  it('reads the rollback marker into the plan', async () => {
    machinesOf.mockResolvedValue([
      {
        ...machine,
        config: { env: { ROLLED_BACK_FROM: 'registry.fly.io/cdwr-cms:x' } }
      }
    ]);
    releasesOf.mockResolvedValue([
      release(2, 'deployment-2'),
      release(1, 'deployment-1')
    ]);
    const stdout: string[] = [];

    await runRollback(['cdwr-cms', '--dry-run', '--json'], stdout);

    expect(JSON.stringify(JSON.parse(stdout.join('')))).toContain(
      '"rolledBack":true'
    );
  });
});
