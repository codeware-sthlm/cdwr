import { releaseChangelog, releasePublish, releaseVersion } from 'nx/release';

import { EXIT } from '../cli/errors';
import { memoryPrefs } from '../cli/prefs';
import { runCommand } from '../cli/run';
import { run as shellRun } from '../services/shell';
import { fakeUi } from '../testing/fake-ui';

import command from './release';

vi.mock('nx/release', () => ({
  releaseVersion: vi.fn(),
  releaseChangelog: vi.fn().mockResolvedValue({}),
  releasePublish: vi.fn()
}));

vi.mock('@nx/devkit', () => ({
  readJsonFile: vi.fn().mockReturnValue({ name: 'root', version: '1.0.0' }),
  writeJsonFile: vi.fn(),
  createProjectGraphAsync: vi.fn().mockResolvedValue({
    nodes: {
      pkg: {
        name: 'pkg',
        type: 'lib',
        data: { targets: { 'nx-release-publish': {} } }
      }
    }
  }),
  getPackageManagerCommand: vi.fn().mockReturnValue({ exec: 'pnpm exec' })
}));

vi.mock('npm-whoami', () => ({
  default: (cb: (err: unknown, user?: string) => void) => cb(null, 'someuser')
}));

/** git as on a main level with origin/main; every other command says nothing */
const onMain = vi.hoisted(() => async (_binary: string, args: string[]) => ({
  stdout: args.includes('--show-current')
    ? 'main\n'
    : args.includes('--count')
      ? '0\t0\n'
      : '',
  stderr: ''
}));

vi.mock('../services/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/shell')>();
  return {
    ...actual,
    run: vi.fn(onMain),
    runStreaming: vi.fn().mockResolvedValue(undefined)
  };
});

const run = async (argv: string[]) => {
  const ui = fakeUi([], false);
  const exit = await runCommand({
    name: 'release',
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
  // A failed run says why, instead of an exit code alone
  if (ui.printed.error.length) throw new Error(ui.printed.error.join(' | '));
  return exit;
};

describe('release', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(shellRun).mockImplementation(onMain);
  });

  it('refuses to run off main, before previewing anything', async () => {
    vi.mocked(shellRun).mockImplementation(async (binary, args) =>
      args.includes('--show-current')
        ? { stdout: 'fix/x\n', stderr: '' }
        : onMain(binary, args)
    );

    expect(
      await run(['--mode', 'release', '--postpone-publish', '--yes'])
    ).toBe(EXIT.failed);
    expect(releaseVersion).not.toHaveBeenCalled();
  });

  it('ends after the plan when there is no version to release', async () => {
    vi.mocked(releaseVersion).mockResolvedValue({
      projectsVersionData: {
        pkg: { currentVersion: '1.0.0', newVersion: null }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const exit = await run([
      '--mode',
      'release',
      '--postpone-publish',
      '--yes'
    ]);

    expect(exit).toBe(0);
    expect(releaseChangelog).not.toHaveBeenCalled();
    expect(releasePublish).not.toHaveBeenCalled();
  });

  it('checks again before bumping, in case main moved after the plan', async () => {
    vi.mocked(releaseVersion).mockResolvedValue({
      projectsVersionData: {
        pkg: { currentVersion: '1.0.0', newVersion: '1.1.0' }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    let counted = 0;
    vi.mocked(shellRun).mockImplementation(async (binary, args) =>
      args.includes('--count') && counted++ > 0
        ? { stdout: '0\t1\n', stderr: '' }
        : onMain(binary, args)
    );

    const exit = await run([
      '--mode',
      'release',
      '--postpone-publish',
      '--yes'
    ]);

    expect(exit).toBe(EXIT.failed);
    expect(releaseVersion).not.toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: false })
    );
  });

  it('defers to GitHub Actions when a version bump is postponed', async () => {
    vi.mocked(releaseVersion).mockResolvedValue({
      projectsVersionData: {
        pkg: { currentVersion: '1.0.0', newVersion: '1.1.0' }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const exit = await run([
      '--mode',
      'release',
      '--postpone-publish',
      '--yes'
    ]);

    expect(exit).toBe(0);
    expect(releaseVersion).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        groups: ['nx-plugins', 'packages'],
        dryRun: true
      })
    );
    expect(releaseVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        groups: ['nx-plugins', 'packages'],
        dryRun: false
      })
    );
    expect(releaseChangelog).toHaveBeenCalledWith(
      expect.objectContaining({ groups: ['nx-plugins', 'packages'] })
    );
    expect(releasePublish).not.toHaveBeenCalled();
  });

  it('publishes directly in publish mode with a valid OTP', async () => {
    vi.mocked(releasePublish).mockResolvedValue({ pkg: { code: 0 } });

    const exit = await run(['--mode', 'publish', '--otp', '123456', '--yes']);

    expect(exit).toBe(0);
    expect(releasePublish).toHaveBeenCalledWith(
      expect.objectContaining({ otp: '123456', projects: ['pkg'] })
    );
  });
});
