import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { CommandError } from '../../services/shell';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

type Call = [string, string[], { input?: string } | undefined];

const run =
  vi.fn<(...args: Call) => Promise<{ stdout: string; stderr: string }>>();
const release = vi.fn(async () => undefined);
const hold =
  vi.fn<
    (bin: string, args: string[], ready: string) => Promise<() => Promise<void>>
  >();
vi.mock('../../services/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/shell')>();
  return {
    ...actual,
    run: (...a: Call) => run(...a),
    hold: (bin: string, args: string[], ready: string) =>
      hold(bin, args, ready),
    sleep: async () => undefined
  };
});

const ok = (stdout = '') => ({ stdout, stderr: '' });
const fail = (code: number) => new CommandError('ssh', '', '', code);

/** The remote command of an ssh call, without the host options */
const remote = (call: Call) => call[1].slice(3).join(' ');

describe('agent deploy', () => {
  let root: string;
  let ui: ReturnType<typeof fakeUi>;

  beforeEach(() => {
    run.mockReset();
    release.mockClear();
    hold.mockReset();
    hold.mockResolvedValue(release);
    ui = fakeUi([]);
    root = mkdtempSync(join(tmpdir(), 'cdwr-deploy-'));
    mkdirSync(join(root, 'apps/agent-host'), { recursive: true });
    writeFileSync(join(root, 'apps/agent-host/compose.yaml'), 'services: {}\n');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function deploy(argv: string[]) {
    const command = (await import('./deploy')).default;
    return runCommand({
      name: 'agent deploy',
      command,
      argv,
      root,
      env: {},
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: () => undefined
    });
  }

  const calls = (): string[] =>
    run.mock.calls.filter((c) => c[0] === 'ssh').map((c) => remote(c));

  it('dry run resolves the tag and touches nothing', async () => {
    run.mockResolvedValueOnce(ok('abcdef0123456789\n'));
    const exit = await deploy(['--host', 'nuc', '--dry-run']);
    expect(exit).toBe(EXIT.ok);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toBe('gh');
    expect(JSON.stringify(ui.printed)).toContain('sha-abcdef0');
  });

  it('rejects a bad tag before any call', async () => {
    const exit = await deploy(['--host', 'nuc', '--tag', 'latest', '--yes']);
    expect(exit).toBe(EXIT.failed);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the steps in order with a running container', async () => {
    run.mockImplementation(async (bin, args) => {
      const cmd = args.slice(3).join(' ');
      if (bin === 'ssh' && cmd.includes('State.Running')) return ok('true\n');
      if (bin === 'ssh' && cmd.includes('test -e')) throw fail(1);
      if (bin === 'ssh' && cmd.includes('State.Status')) {
        return ok('sha256:abc=running\n');
      }
      return ok();
    });
    const exit = await deploy([
      '--host',
      'nuc',
      '--tag',
      'sha-abcdef0',
      '--yes'
    ]);
    expect(exit).toBe(EXIT.ok);
    const steps = calls();
    const at = (needle: string) => steps.findIndex((s) => s.includes(needle));
    expect(at('State.Running')).toBe(0);
    expect(at('touch')).toBeGreaterThan(0);
    expect(at('lock')).toBeGreaterThan(at('touch'));
    expect(at('tee /opt/cdwr-agent/compose.yaml')).toBeGreaterThan(at('lock'));
    expect(at('tee /opt/cdwr-agent/image.env')).toBeGreaterThan(
      at('compose.yaml')
    );
    expect(at('pull')).toBeGreaterThan(at('image.env'));
    expect(at('up -d')).toBeGreaterThan(at('pull'));
    expect(at('rm -f')).toBeGreaterThan(at('up -d'));
    expect(at('State.Status')).toBeGreaterThan(at('rm -f'));
    const tagCall = run.mock.calls.find(
      (c) => c[1].includes('tee') && c[1].includes('/opt/cdwr-agent/image.env')
    );
    expect(tagCall?.[2]?.input).toBe('AGENT_IMAGE_TAG=sha-abcdef0\n');
  });

  describe('the host deploy lock', () => {
    const running = async (_bin: string, args: string[]) => {
      const cmd = args.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.includes('test -e')) throw fail(1);
      if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
      return ok();
    };

    it('is held before the first ssh step and released after the last', async () => {
      const order: string[] = [];
      hold.mockImplementation(async () => {
        order.push('lock');
        return async () => {
          order.push('release');
        };
      });
      run.mockImplementation(async (bin, args) => {
        if (bin === 'ssh') order.push(args.slice(3).join(' '));
        return running(bin, args);
      });
      const exit = await deploy([
        '--host',
        'nuc',
        '--tag',
        'main',
        '--wait',
        '5',
        '--yes'
      ]);
      expect(exit).toBe(EXIT.ok);
      expect(order[0]).toBe('lock');
      expect(order.at(-1)).toBe('release');
      const [bin, args, ready] = hold.mock.calls[0] ?? [];
      expect(bin).toBe('ssh');
      expect(ready).toBe('locked');
      expect(args?.slice(3).join(' ')).toBe(
        "flock -w 300 -E 75 /opt/cdwr-agent/deploy.lock sh -c 'echo locked && exec cat >/dev/null'"
      );
    });

    it('is released when the deploy fails', async () => {
      run.mockImplementation(async (bin, args) => {
        if (args.slice(3).join(' ').includes('pull')) throw fail(1);
        return running(bin, args);
      });
      const exit = await deploy(['--host', 'nuc', '--tag', 'main', '--yes']);
      expect(exit).toBe(EXIT.failed);
      expect(release).toHaveBeenCalledTimes(1);
    });

    it('changes nothing while the self-deploy holds it', async () => {
      hold.mockRejectedValue(new CommandError('ssh', '', '', 75));
      const exit = await deploy(['--host', 'nuc', '--tag', 'main', '--yes']);
      expect(exit).toBe(EXIT.failed);
      expect(calls()).toEqual([]);
      expect(JSON.stringify(ui.printed)).toContain('self-deploy held');
    });

    it('changes nothing when the lock cannot be taken at all', async () => {
      hold.mockRejectedValue(
        new CommandError('ssh', '', 'flock: not found', 127)
      );
      const exit = await deploy(['--host', 'nuc', '--tag', 'main', '--yes']);
      expect(exit).toBe(EXIT.failed);
      expect(calls()).toEqual([]);
      expect(JSON.stringify(ui.printed)).toContain('Could not take');
    });
  });

  it('skips pause and wait when no container runs yet', async () => {
    run.mockImplementation(async (_bin, args) => {
      const cmd = args.slice(3).join(' ');
      if (cmd.includes('State.Running')) throw fail(1);
      if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
      return ok();
    });
    const exit = await deploy(['--host', 'nuc', '--tag', 'main', '--yes']);
    expect(exit).toBe(EXIT.ok);
    const steps = calls();
    expect(steps.some((s) => s.includes('touch'))).toBe(false);
    expect(steps.some((s) => s.includes('test -e'))).toBe(false);
    expect(steps.some((s) => s.includes('rm -f'))).toBe(false);
    expect(steps.some((s) => s.includes('up -d'))).toBe(true);
  });

  it('unpauses and stops when the queue stays busy', async () => {
    run.mockImplementation(async (_bin, args) => {
      const cmd = args.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith('test -e /home/agent/.cdwr/agent-queue/paused')) {
        throw fail(1);
      }
      return ok();
    });
    const exit = await deploy([
      '--host',
      'nuc',
      '--tag',
      'main',
      '--wait',
      '0',
      '--yes'
    ]);
    expect(exit).toBe(EXIT.failed);
    const steps = calls();
    expect(steps.at(-1)).toContain('rm -f');
    expect(steps.some((s) => s.includes('pull'))).toBe(false);
    expect(steps.some((s) => s.includes('image.env'))).toBe(false);
  });

  const args = ['--host', 'nuc', '--tag', 'main', '--yes'];

  it('leaves a pause the user set in place', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith('test -e /home/agent/.cdwr/agent-queue/paused')) {
        return ok();
      }
      if (cmd.includes('test -e')) throw fail(1);
      if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
      return ok();
    });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    const steps = calls();
    expect(steps.some((s) => s.includes('touch'))).toBe(false);
    expect(steps.some((s) => s.includes('rm -f'))).toBe(false);
    expect(JSON.stringify(ui.printed)).toContain('already paused');
  });

  it('unpauses and hints when the pull fails after pausing', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.includes('test -e')) throw fail(1);
      if (cmd.includes('pull')) throw fail(5);
      return ok();
    });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.failed);
    const steps = calls();
    expect(steps.some((s) => s.includes('up -d'))).toBe(false);
    expect(steps.at(-1)).toContain('rm -f');
    expect(JSON.stringify(ui.printed)).toContain('--tag');
  });

  it('unpauses and rethrows when the idle wait itself fails', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith('test -e /home/agent/.cdwr/agent-queue/paused')) {
        throw fail(1);
      }
      if (cmd.endsWith('test -e /home/agent/.cdwr/agent-queue/lock')) {
        throw new CommandError('ssh', '', 'connection lost', 255);
      }
      return ok();
    });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.failed);
    const steps = calls();
    expect(steps.at(-1)).toContain('rm -f');
    expect(steps.some((s) => s.includes('pull'))).toBe(false);
    expect(JSON.stringify(ui.printed)).toContain('connection lost');
  });

  it('says the queue may still be paused when the unpause fails after a busy timeout', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith('test -e /home/agent/.cdwr/agent-queue/paused')) {
        throw fail(1);
      }
      if (cmd.includes('rm -f')) throw fail(255);
      return ok();
    });
    const exit = await deploy([...args.slice(0, -1), '--wait', '0', '--yes']);
    expect(exit).toBe(EXIT.failed);
    const printed = JSON.stringify(ui.printed);
    expect(printed).toContain('may still be paused');
    expect(printed).toContain(
      'ssh nuc docker exec cdwr-agent rm -f /home/agent/.cdwr/agent-queue/paused'
    );
  });

  it('says the queue may still be paused when the unpause fails after a failed pull', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.includes('test -e')) throw fail(1);
      if (cmd.includes('pull')) throw fail(5);
      if (cmd.includes('rm -f')) throw fail(255);
      return ok();
    });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.failed);
    const printed = JSON.stringify(ui.printed);
    expect(printed).toContain('may still be paused');
    expect(printed).not.toContain('the queue was resumed');
  });

  const implementLock = (pidFile: () => ReturnType<typeof ok>) => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith('implement.lock')) return ok();
      if (cmd.includes('test -e')) throw fail(1);
      if (cmd.includes('implement.lock/pid')) return pidFile();
      if (cmd.includes('/proc/4242')) {
        if (alive) return ok();
        throw fail(1);
      }
      if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
      return ok();
    });
  };
  let alive = false;

  it('treats an implement.lock with a dead pid as not busy', async () => {
    alive = false;
    implementLock(() => ok('4242\n'));
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    expect(calls().some((s) => s.includes('image.env'))).toBe(true);
  });

  it('waits while the implement.lock pid is alive', async () => {
    alive = true;
    implementLock(() => ok('4242\n'));
    const exit = await deploy([...args.slice(0, -1), '--wait', '0', '--yes']);
    expect(exit).toBe(EXIT.failed);
    expect(calls().some((s) => s.includes('image.env'))).toBe(false);
  });

  const QUEUE = '/home/agent/.cdwr/agent-queue';

  /**
   * An implementing session polling in a wait.sh (pid 5151); `isWait` is asked
   * once per check, so a script can send it back to work between checks
   */
  const session = (opts: {
    isWait: () => boolean;
    runLockPid?: string;
    implementing?: boolean;
  }) => {
    const { implementing = true } = opts;
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.endsWith(`test -e ${QUEUE}/paused`)) throw fail(1);
      if (cmd.endsWith(`test -e ${QUEUE}/lock`)) {
        if (opts.runLockPid) return ok();
        throw fail(1);
      }
      if (cmd.endsWith(`cat ${QUEUE}/lock/pid`)) {
        return ok(`${opts.runLockPid}\n`);
      }
      if (cmd.includes('/proc/9999')) throw fail(1);
      if (cmd.endsWith(`test -e ${QUEUE}/implement.lock`)) {
        if (implementing) return ok();
        throw fail(1);
      }
      if (cmd.endsWith('implement.lock/pid')) return ok('4242\n');
      if (cmd.endsWith('implement.lock/key')) return ok('COD-752 answered\n');
      if (cmd.endsWith('implement.lock/waiting')) return ok('5151\n');
      if (cmd.includes('grep -qa wait.sh')) {
        if (opts.isWait()) return ok();
        throw fail(1);
      }
      if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
      return ok();
    });
  };

  const greps = () => calls().filter((s) => s.includes('grep -qa'));

  it('does not wait for a session that only waits in wait.sh, and names it', async () => {
    session({ isWait: () => true });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    // One look before the pull, one before the restart
    expect(greps()).toHaveLength(2);
    expect(calls().some((s) => s.includes('up -d'))).toBe(true);
    expect(JSON.stringify(ui.printed)).toContain(
      'Interrupted COD-752 (COD-752 answered), which was waiting in wait.sh; the next tick resumes it'
    );
  });

  it('waits as before while the session works', async () => {
    let n = 0;
    session({ isWait: () => ++n > 2 });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    expect(greps().length).toBeGreaterThan(2);
    expect(calls().some((s) => s.includes('up -d'))).toBe(true);
  });

  it('waits again when the session is working after the pull, then restarts', async () => {
    const script = [true, false, true];
    session({ isWait: () => script.shift() ?? true });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    expect(greps()).toHaveLength(3);
    const steps = calls();
    expect(steps.findIndex((s) => s.includes('up -d'))).toBeGreaterThan(
      steps.findIndex((s) => s.includes('pull'))
    );
  });

  it('stops before the restart when the session stays busy after the pull', async () => {
    const script = [true];
    session({ isWait: () => script.shift() ?? false });
    const exit = await deploy([...args.slice(0, -1), '--wait', '0', '--yes']);
    expect(exit).toBe(EXIT.failed);
    const steps = calls();
    expect(steps.some((s) => s.includes('pull'))).toBe(true);
    expect(steps.some((s) => s.includes('up -d'))).toBe(false);
    expect(steps.at(-1)).toContain('rm -f');
    const printed = JSON.stringify(ui.printed);
    expect(printed).toContain('the container was not restarted');
    expect(printed).toContain('Run the same deploy again');
  });

  it('with --force skips both checks and says what it cut', async () => {
    session({ isWait: () => false });
    const exit = await deploy([...args, '--force']);
    expect(exit).toBe(EXIT.ok);
    // Only one look, to report; nothing is waited for
    expect(greps()).toHaveLength(1);
    expect(calls().some((s) => s.includes('up -d'))).toBe(true);
    expect(JSON.stringify(ui.printed)).toContain(
      'Cut COD-752 (COD-752 answered) while it was working'
    );
  });

  it('raises the plan to destructive with --force only', async () => {
    const { plan } = (await import('./deploy')).default;
    const ctx = { root } as never;
    const base = { host: 'nuc', tag: 'main', wait: 30 };
    expect((await plan(ctx, { ...base, force: true })).danger).toBe(
      'destructive'
    );
    expect((await plan(ctx, { ...base, force: false })).danger).toBeUndefined();
  });

  it('treats a run lock with a dead pid as not busy', async () => {
    session({ isWait: () => true, runLockPid: '9999', implementing: false });
    const exit = await deploy(args);
    expect(exit).toBe(EXIT.ok);
    expect(calls().some((s) => s.includes('up -d'))).toBe(true);
    expect(greps()).toHaveLength(0);
  });

  it('uploads the compose file only after the wait', async () => {
    run.mockImplementation(async (_bin, a) => {
      const cmd = a.slice(3).join(' ');
      if (cmd.includes('State.Running')) return ok('true\n');
      if (cmd.includes('test -e')) throw fail(1);
      return ok();
    });
    await deploy(args);
    const steps = calls();
    const at = (needle: string) => steps.findIndex((s) => s.includes(needle));
    const upload = at('tee /opt/cdwr-agent/compose.yaml');
    expect(upload).toBeGreaterThan(at('lock'));
    expect(upload).toBeLessThan(at('tee /opt/cdwr-agent/image.env'));
  });

  describe('previous files, hold and record', () => {
    const NEWEST = 'abcdef0123456789\n';
    const GATE = '/opt/agent-queue/deploy-gate.sh';

    /** A running, idle container; `env` is what image.env holds (undefined: absent), `gate` whether the image has deploy-gate.sh */
    const host = (opts: {
      newest?: string | null;
      env?: string;
      gate?: boolean;
      recordFails?: boolean;
    }) => {
      const { newest = NEWEST, env, gate = true, recordFails } = opts;
      run.mockImplementation(async (bin, a) => {
        if (bin === 'gh') {
          if (newest === null) throw fail(1);
          return ok(newest);
        }
        const cmd = a.slice(3).join(' ');
        if (cmd.includes('State.Running')) return ok('true\n');
        if (cmd === 'cat /opt/cdwr-agent/image.env') {
          if (env === undefined) throw fail(1);
          return ok(env);
        }
        if (cmd.includes('test -e')) throw fail(1);
        if (cmd.endsWith(`test -x ${GATE}`) && !gate) throw fail(1);
        if (cmd.endsWith(`${GATE} record`) && recordFails) throw fail(3);
        if (cmd.includes('State.Status')) return ok('sha256:abc=running\n');
        return ok();
      });
    };

    const inputOf = (needle: string) =>
      run.mock.calls.find((c) => c[1].join(' ').includes(needle))?.[2]?.input;

    it('copies image.env and compose.yaml before they are overwritten', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(await deploy(args)).toBe(EXIT.ok);
      const steps = calls();
      const at = (needle: string) => steps.indexOf(needle);
      const base = '/opt/cdwr-agent';
      expect(
        at(`cp -f ${base}/image.env ${base}/image.env.previous`)
      ).toBeGreaterThan(at('cat /opt/cdwr-agent/image.env'));
      expect(
        at(`cp -f ${base}/compose.yaml ${base}/compose.yaml.previous`)
      ).toBeLessThan(at(`tee ${base}/compose.yaml`));
      expect(
        at(`cp -f ${base}/image.env ${base}/image.env.previous`)
      ).toBeLessThan(at(`tee ${base}/image.env`));
    });

    it('keeps the desk tag the self-deploy pinned', async () => {
      host({
        env: 'AGENT_IMAGE_TAG=sha-1111111\nDESK_IMAGE_TAG=sha-2222222\n'
      });
      expect(await deploy(args)).toBe(EXIT.ok);
      expect(inputOf('tee /opt/cdwr-agent/image.env')).toMatch(
        /^AGENT_IMAGE_TAG=\S+\nDESK_IMAGE_TAG=sha-2222222\n$/
      );
    });

    it('skips the copies on a first deploy', async () => {
      host({});
      expect(await deploy(args)).toBe(EXIT.ok);
      expect(calls().some((s) => s.startsWith('cp -f'))).toBe(false);
      expect(inputOf(`${GATE} record`)).toContain('"previous":null');
    });

    it('keeps the previous files on a redeploy of the running tag', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-abcdef0\n' });
      expect(
        await deploy(['--host', 'nuc', '--tag', 'sha-abcdef0', '--yes'])
      ).toBe(EXIT.ok);
      expect(calls().some((s) => s.startsWith('cp -f'))).toBe(false);
    });

    it('holds the newest build when an older tag is given', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(
        await deploy(['--host', 'nuc', '--tag', 'sha-2222222', '--yes'])
      ).toBe(EXIT.ok);
      const steps = calls();
      const hold = steps.indexOf('tee /opt/cdwr-agent/hold');
      // Once the tag runs, so a failed deploy leaves no hold behind
      expect(hold).toBeGreaterThan(steps.findIndex((s) => s.includes('up -d')));
      expect(inputOf('tee /opt/cdwr-agent/hold')).toBe('sha-abcdef0\n');
      expect(steps.some((s) => s === 'rm -f /opt/cdwr-agent/hold')).toBe(false);
    });

    it('lifts the hold when the newest build is deployed', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(
        await deploy(['--host', 'nuc', '--tag', 'sha-abcdef0', '--yes'])
      ).toBe(EXIT.ok);
      const steps = calls();
      expect(steps).toContain('rm -f /opt/cdwr-agent/hold');
      expect(steps.some((s) => s.includes('tee /opt/cdwr-agent/hold'))).toBe(
        false
      );
    });

    it('lifts the hold when no tag is given', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(await deploy(['--host', 'nuc', '--yes'])).toBe(EXIT.ok);
      expect(calls()).toContain('rm -f /opt/cdwr-agent/hold');
    });

    it('leaves the hold alone and says so when the newest build cannot be found', async () => {
      host({ newest: null, env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(await deploy(args)).toBe(EXIT.ok);
      const steps = calls();
      expect(steps.some((s) => s.includes('/opt/cdwr-agent/hold'))).toBe(false);
      expect(JSON.stringify(ui.printed)).toContain(
        'newest build was not found'
      );
    });

    it('records the deploy in the container after the restart', async () => {
      host({ env: 'AGENT_IMAGE_TAG=sha-1111111\n' });
      expect(
        await deploy(['--host', 'nuc', '--tag', 'sha-abcdef0', '--yes'])
      ).toBe(EXIT.ok);
      const steps = calls();
      const record = steps.findIndex((s) =>
        s.includes(`docker exec -i cdwr-agent ${GATE} record`)
      );
      expect(record).toBeGreaterThan(
        steps.findIndex((s) => s.includes('up -d'))
      );
      const body = JSON.parse(inputOf(`${GATE} record`) ?? '{}');
      expect(body).toMatchObject({
        tag: 'sha-abcdef0',
        previous: 'sha-1111111',
        by: 'mac',
        phase: 'ok',
        reason: null,
        failed: null
      });
      expect(body.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it('says so and still succeeds when the image has no deploy-gate.sh', async () => {
      host({ gate: false });
      expect(await deploy(args)).toBe(EXIT.ok);
      expect(calls().some((s) => s.endsWith(`${GATE} record`))).toBe(false);
      expect(JSON.stringify(ui.printed)).toContain('not recorded');
    });

    it('does not fail the deploy when the record fails', async () => {
      host({ recordFails: true });
      expect(await deploy(args)).toBe(EXIT.ok);
      expect(JSON.stringify(ui.printed)).toContain('not recorded');
    });
  });
});
