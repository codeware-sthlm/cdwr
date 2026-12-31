import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { CommandError } from '../../services/shell';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

type Call = [
  string,
  string[],
  { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number } | undefined
];

const run =
  vi.fn<(...args: Call) => Promise<{ stdout: string; stderr: string }>>();
vi.mock('../../services/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/shell')>();
  return { ...actual, run: (...a: Call) => run(...a) };
});

const getFunction = vi.fn();
vi.mock('../../services/supabase-management', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../services/supabase-management')>();
  return {
    ...actual,
    getFunction: (...a: unknown[]) => getFunction(...a)
  };
});

const FUNCTIONS = 'tools/cdwr/agent-queue/supabase/functions';
const REF = 'abcdefghijklmnopqrst';
const ENV = {
  AGENT_SUPABASE_URL: `https://${REF}.supabase.co`,
  SUPABASE_ACCESS_TOKEN: ' sbp_secret '
};

const ok = { stdout: '', stderr: '' };

describe('agent supabase-function', () => {
  let root: string;
  let ui: ReturnType<typeof fakeUi>;
  let printed: string;

  beforeEach(() => {
    run.mockReset();
    getFunction.mockReset();
    ui = fakeUi([]);
    printed = '';
    root = mkdtempSync(join(tmpdir(), 'cdwr-function-'));
    mkdirSync(join(root, FUNCTIONS, 'one'), { recursive: true });
    mkdirSync(join(root, FUNCTIONS, '_shared'), { recursive: true });
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function deploy(argv: string[], env: Record<string, string> = ENV) {
    const command = (await import('./supabase-function')).default;
    return runCommand({
      name: 'agent supabase-function',
      command,
      argv,
      root,
      env,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text: string) => {
        printed += text;
      }
    });
  }

  it('plan: reports the live version of a deployed function', async () => {
    getFunction.mockResolvedValue({
      slug: 'one',
      version: 7,
      status: 'ACTIVE'
    });
    expect(await deploy(['one', '--dry-run', '--json'])).toBe(EXIT.ok);
    expect(getFunction).toHaveBeenCalledWith('sbp_secret', REF, 'one');
    expect(run).not.toHaveBeenCalled();
    expect(JSON.parse(printed).plan.json).toEqual({
      name: 'one',
      environment: 'production',
      exists: true,
      version: 7
    });
  });

  it('plan: a function that is not deployed yet', async () => {
    getFunction.mockResolvedValue(null);
    expect(await deploy(['one', '--dry-run', '--json'])).toBe(EXIT.ok);
    expect(JSON.parse(printed).plan.json).toEqual({
      name: 'one',
      environment: 'production',
      exists: false,
      version: null
    });
  });

  it('needs the access token', async () => {
    expect(
      await deploy(['one', '--dry-run'], {
        AGENT_SUPABASE_URL: ENV.AGENT_SUPABASE_URL
      })
    ).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).toContain(
      'SUPABASE_ACCESS_TOKEN is not set'
    );
    expect(getFunction).not.toHaveBeenCalled();
  });

  it('needs the project url', async () => {
    expect(
      await deploy(['one', '--dry-run'], { SUPABASE_ACCESS_TOKEN: 'sbp_x' })
    ).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).toContain(
      'AGENT_SUPABASE_URL is not set'
    );
    expect(getFunction).not.toHaveBeenCalled();
  });

  it('refuses a folder that does not exist', async () => {
    expect(await deploy(['two', '--dry-run'])).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).toContain(
      'two is not a function folder'
    );
    expect(getFunction).not.toHaveBeenCalled();
  });

  it('refuses _shared', async () => {
    expect(await deploy(['_shared', '--dry-run'])).not.toBe(EXIT.ok);
    expect(getFunction).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a symlinked folder', async () => {
    symlinkSync(join(root, FUNCTIONS, 'one'), join(root, FUNCTIONS, 'link'));
    expect(await deploy(['link', '--dry-run'])).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).toContain('functions/link is a symlink');
    expect(run).not.toHaveBeenCalled();
  });

  it('apply: runs the exact deploy with the token in the environment only', async () => {
    getFunction
      .mockResolvedValueOnce({ slug: 'one', version: 7, status: 'ACTIVE' })
      .mockResolvedValueOnce({ slug: 'one', version: 8, status: 'ACTIVE' });
    run.mockResolvedValue(ok);
    expect(await deploy(['one', '--yes', '--json'])).toBe(EXIT.ok);
    expect(run).toHaveBeenCalledTimes(1);
    const [binary, args, options] = run.mock.calls[0] ?? [];
    expect(binary).toBe('supabase');
    expect(args).toEqual([
      'functions',
      'deploy',
      'one',
      '--use-api',
      '--no-verify-jwt',
      `--remote=${REF}`,
      '--workdir',
      'tools/cdwr/agent-queue',
      '--yes'
    ]);
    expect(args?.join(' ')).not.toContain('sbp_secret');
    expect(options?.cwd).toBe(root);
    expect(options?.env?.['SUPABASE_ACCESS_TOKEN']).toBe('sbp_secret');
    expect(options?.timeout).toBe(5 * 60_000);
    const json = JSON.parse(printed).result;
    expect(json.name).toBe('one');
    expect(json.version).toBe(8);
    expect(new Date(json.deployedAt).toISOString()).toBe(json.deployedAt);
  });

  it('apply: a failed deploy surfaces the error line only', async () => {
    getFunction.mockResolvedValue(null);
    run.mockRejectedValue(
      new CommandError(
        'supabase',
        '',
        '\nBundling Function: one\nerror: bundle failed\nTry --debug\n',
        1
      )
    );
    expect(await deploy(['one', '--yes'])).toBe(EXIT.failed);
    const text = JSON.stringify(ui.printed);
    expect(text).toContain('error: bundle failed');
    expect(text).not.toContain('Bundling Function');
    expect(text).not.toContain('sbp_secret');
  });
});
