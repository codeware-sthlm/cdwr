import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const run =
  vi.fn<
    (
      bin: string,
      args: string[],
      opts?: { cwd?: string }
    ) => Promise<{ stdout: string; stderr: string }>
  >();

const runInteractive =
  vi.fn<(binary: string, args: string[]) => Promise<number | null>>();

vi.mock('../../services/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/shell')>();
  return {
    ...actual,
    run: (bin: string, args: string[], opts?: { cwd?: string }) =>
      run(bin, args, opts),
    runInteractive: (binary: string, args: string[]) =>
      runInteractive(binary, args)
  };
});

describe('agent worktree prune', () => {
  let dir: string;
  let main: string;
  let done: string;
  let kill: ReturnType<typeof vi.spyOn>;
  let ps: string;
  let listing: string;
  let calls: string[];
  let cwds: (string | undefined)[];
  let status: string;
  let pr: string;
  let out: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cdwr-prune-'));
    vi.stubEnv('HOME', join(dir, 'home'));
    status = '';
    pr =
      '{"number":1,"state":"MERGED","headRefOid":"tip","mergedAt":"2020-01-01T00:00:00Z","closedAt":"2020-01-01T00:00:00Z"}';
    out = [];
    runInteractive.mockReset();
    main = join(dir, 'codeware');
    done = join(dir, 'codeware-cod-1');
    mkdirSync(main);
    mkdirSync(done);
    calls = [];
    cwds = [];
    listing = `worktree ${main}\nHEAD a\nbranch refs/heads/main\n\nworktree ${done}\nHEAD b\nbranch refs/heads/cod-1\n`;
    ps = '';
    kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    run.mockReset();
    run.mockImplementation(async (bin, args, opts) => {
      calls.push(`${bin} ${args.join(' ')}`);
      cwds.push(opts?.cwd);
      if (bin === 'ps' && args[0] === '-o') {
        // One pid's args, as `ps -o args= -p <pid>` prints them; exit 1 when it is gone
        const line = ps
          .split('\n')
          .find((l) => l.trim().split(/\s+/)[0] === args[3]);
        if (!line) throw new Error('ps: no such process');
        return {
          stdout: `${line.trim().replace(/^\d+\s+/, '')}\n`,
          stderr: ''
        };
      }
      if (bin === 'ps') return { stdout: ps, stderr: '' };
      if (bin === 'git' && args[0] === 'worktree' && args[1] === 'list') {
        return { stdout: listing, stderr: '' };
      }
      if (bin === 'git' && args[0] === 'worktree' && args[1] === 'remove') {
        listing = listing.split('\n\n')[0];
      }
      if (bin === 'gh') return { stdout: `[${pr}]`, stderr: '' };
      if (bin === 'git' && args[0] === '-C' && args[2] === 'status') {
        return { stdout: status, stderr: '' };
      }
      if (bin === 'git' && args[0] === 'rev-parse') {
        return { stdout: 'tip\n', stderr: '' };
      }
      return { stdout: '', stderr: '' };
    });
  });

  afterEach(() => {
    kill.mockRestore();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  async function prune(argv: string[], env: Record<string, string> = {}) {
    const ui = fakeUi([]);
    const command = (await import('./worktree-prune')).default;
    const exit = await runCommand({
      name: 'agent worktree prune',
      command,
      argv,
      root: main,
      env,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text) => out.push(text)
    });
    return { exit, ui };
  }

  const daemon = (path: string) =>
    ` 4242 node ${path}/node_modules/.pnpm/nx@22.0.0/node_modules/nx/src/daemon/server/start.js\n`;

  it('stops the daemon before the worktree is removed', async () => {
    const { exit } = await prune(['--yes']);
    expect(exit).toBe(EXIT.ok);
    const stop = calls.findIndex((c) => c.includes('nx daemon --stop'));
    const remove = calls.findIndex((c) => c.startsWith('git worktree remove'));
    expect(calls[stop]).toBe(`pnpm -C ${done} exec nx daemon --stop`);
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(remove);
  });

  it('removes the worktree when the daemon stop fails', async () => {
    const base =
      run.getMockImplementation() ??
      (async () => ({
        stdout: '',
        stderr: ''
      }));
    run.mockImplementation(async (bin, args) => {
      if (bin === 'pnpm') throw new Error('no daemon');
      return base(bin, args);
    });
    const { exit, ui } = await prune(['--yes']);
    expect(exit).toBe(EXIT.ok);
    expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(true);
    expect(ui.printed.warn.join(' ')).toContain('no daemon');
  });

  it('stops orphan daemons whose worktree is gone, not the main checkout one', async () => {
    ps =
      daemon(join(dir, 'codeware-cod-9')) + daemon(main).replace('4242', '1');
    await prune(['--yes']);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
  });

  it('stops the leftover daemon of a worktree it just removed', async () => {
    ps = daemon(done);
    await prune(['--yes']);
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
  });

  it('stops the daemon of a listed worktree whose directory is gone', async () => {
    const gone = join(dir, 'codeware-cod-7');
    listing += `\nworktree ${gone}\nHEAD c\nbranch refs/heads/cod-7\n`;
    ps = daemon(gone);
    await prune(['--yes']);
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
  });

  it('leaves a pid alone that no longer runs the orphan', async () => {
    ps = daemon(join(dir, 'codeware-cod-9'));
    const base = run.getMockImplementation();
    run.mockImplementation(async (bin, args) => {
      if (bin === 'ps' && args[0] === '-o') {
        return { stdout: 'vim notes.txt\n', stderr: '' };
      }
      return base!(bin, args);
    });
    await prune(['--yes']);
    expect(kill).not.toHaveBeenCalled();
  });

  it('lists and removes against the clone AGENT_QUEUE_WORKTREE_REPO names', async () => {
    const session = join(dir, 'codeware-session');
    mkdirSync(session);
    await prune(['--yes'], { AGENT_QUEUE_WORKTREE_REPO: session });
    expect(cwds[0]).toBe(session);
    expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(true);
    expect(cwds.filter((c) => c === main)).toEqual([]);
  });

  it('removes a tree holding only build output by force, without a patch', async () => {
    status = '?? dist/\0?? tmp/\0';
    const { exit } = await prune(['--yes']);
    expect(exit).toBe(EXIT.ok);
    expect(calls).toContain(`git worktree remove --force ${done}`);
    expect(calls.some((c) => c.includes('diff --cached'))).toBe(false);
  });

  it('keeps other uncommitted changes while the PR is less than 7 days done', async () => {
    status = ' M src/a.ts\0';
    pr = `{"number":1,"state":"MERGED","headRefOid":"tip","mergedAt":"${new Date().toISOString()}"}`;
    const { exit } = await prune(['--yes']);
    expect(exit).toBe(EXIT.ok);
    expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(false);
  });

  it('saves one patch of the uncommitted changes, then removes by force', async () => {
    status = ' M src/a.ts\0?? dist/\0?? new.ts\0';
    const home = join(dir, 'home');
    const pruned = join(home, '.cdwr', 'pruned');
    mkdirSync(pruned, { recursive: true });
    const old = join(pruned, 'COD-0-2020-01-01.patch');
    const fresh = join(pruned, 'COD-0-2099-01-01.patch');
    writeFileSync(old, 'old');
    writeFileSync(fresh, 'fresh');
    utimesSync(old, 1e9, 1e9);
    const { exit, ui } = await prune(['--yes', '--json']);
    const patch = join(
      pruned,
      `COD-1-${new Date().toISOString().slice(0, 10)}.patch`
    );
    expect(exit).toBe(EXIT.ok);
    const add = calls.indexOf(`git -C ${done} add -A -- src/a.ts new.ts`);
    const diff = calls.indexOf(
      `git -C ${done} diff --cached --binary --output=${patch} HEAD`
    );
    const remove = calls.indexOf(`git worktree remove --force ${done}`);
    expect(add).toBeGreaterThan(-1);
    expect(diff).toBeGreaterThan(add);
    expect(remove).toBeGreaterThan(diff);
    expect(ui.printed.info.join(' ')).toContain('src/a.ts, new.ts');
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    const json = JSON.parse(out[0]);
    expect(json.result.removed).toMatchObject([
      { path: done, savePatch: true, dirty: ['src/a.ts', 'new.ts'], patch }
    ]);
  });

  it('keeps a worktree whose patch could not be saved, and goes on', async () => {
    status = ' M src/a.ts\0';
    const base = run.getMockImplementation();
    run.mockImplementation(async (bin, args, opts) => {
      if (bin === 'git' && args.includes('add'))
        throw new Error('index locked');
      return base!(bin, args, opts);
    });
    const { exit, ui } = await prune(['--yes', '--json']);
    expect(exit).toBe(EXIT.failed);
    expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(false);
    expect(ui.printed.warn.join(' ')).toContain('index locked');
    const json = JSON.parse(out[0]);
    expect(json.ok).toBe(false);
    expect(json.result.removed).toEqual([]);
    expect(json.result.failed).toEqual([
      { path: done, message: expect.stringContaining('index locked') }
    ]);
  });

  it('goes on after a failed removal, reports it and ends non-zero', async () => {
    const other = join(dir, 'codeware-cod-2');
    mkdirSync(other);
    listing += `\nworktree ${other}\nHEAD c\nbranch refs/heads/cod-2\n`;
    const base = run.getMockImplementation();
    run.mockImplementation(async (bin, args, opts) => {
      if (bin === 'git' && args[1] === 'remove' && args.at(-1) === done) {
        throw new Error('is locked');
      }
      return base!(bin, args, opts);
    });
    const { exit } = await prune(['--yes', '--json']);
    expect(exit).toBe(EXIT.failed);
    expect(calls).toContain(`git worktree remove ${other}`);
    const json = JSON.parse(out[0]);
    expect(json.result.removed.map((r: { path: string }) => r.path)).toEqual([
      other
    ]);
    expect(json.result.failed).toEqual([
      { path: done, message: expect.stringContaining('is locked') }
    ]);
  });

  describe('in the agent container as the queue user', () => {
    const env = { AGENT_QUEUE_HOST: 'container' };
    let exitSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      vi.spyOn(process, 'getuid').mockReturnValue(1000);
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(((
        code?: number
      ) => {
        throw new Error(`exit ${code}`);
      }) as never);
    });

    it('hands over to the session user with its flags, and exits with its code', async () => {
      runInteractive.mockResolvedValue(3);
      await prune(['--yes', '--json'], env);
      expect(runInteractive).toHaveBeenCalledWith('sudo', [
        '-n',
        '-u',
        'session',
        '/opt/agent-host/worktree-prune.sh',
        '--yes',
        '--json'
      ]);
      expect(exitSpy).toHaveBeenCalledWith(3);
      expect(calls).toEqual([]);
    });

    it('prunes itself as the session user', async () => {
      vi.spyOn(process, 'getuid').mockReturnValue(1001);
      const { exit } = await prune(['--yes'], env);
      expect(exit).toBe(EXIT.ok);
      expect(runInteractive).not.toHaveBeenCalled();
      expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(true);
    });
  });

  it('plans the deletion of old patches, and only a real run deletes them', async () => {
    const pruned = join(dir, 'home', '.cdwr', 'pruned');
    mkdirSync(pruned, { recursive: true });
    const old = join(pruned, 'COD-0-2020-01-01.patch');
    writeFileSync(old, 'old');
    utimesSync(old, 1e9, 1e9);
    listing = `worktree ${main}\nHEAD a\nbranch refs/heads/main\n`;

    const dry = await prune(['--dry-run']);
    expect(dry.exit).toBe(EXIT.ok);
    expect(dry.ui.printed.note.join(' ')).toContain(
      'Delete 1 saved patch older than 30 days'
    );
    expect(existsSync(old)).toBe(true);

    const real = await prune(['--yes']);
    expect(real.exit).toBe(EXIT.ok);
    expect(existsSync(old)).toBe(false);
  });

  it('stops nothing on a dry run', async () => {
    ps = daemon(join(dir, 'codeware-cod-9'));
    const { exit } = await prune(['--dry-run']);
    expect(exit).toBe(EXIT.ok);
    expect(kill).not.toHaveBeenCalled();
    expect(calls.some((c) => c.includes('daemon --stop'))).toBe(false);
    expect(calls.some((c) => c.startsWith('git worktree remove'))).toBe(false);
  });
});
