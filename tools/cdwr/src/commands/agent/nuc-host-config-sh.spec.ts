import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL(
    '../../../../../apps/agent-host/nuc/nuc-host-config.sh',
    import.meta.url
  )
);

const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;
const hasGnuDate =
  spawnSync('date', ['-u', '-d', '@0', '+%Y']).stdout?.toString().trim() ===
  '1970';
// As root the script ignores every override and would act on the real host
const isRoot = process.getuid?.() === 0;
const hasFlock = spawnSync('sh', ['-c', 'command -v flock']).status === 0;

// Logs its name and arguments, one line per call
const stub = (name: string) => `#!/bin/bash
echo "${name} $*" >> "$FAKE_DIR/calls.log"
exit 0
`;

describe.skipIf(!hasBash || !hasGnuDate || isRoot)(
  'nuc-host-config.sh',
  { timeout: 20_000 },
  () => {
    requireTools('jq');
    let root: string;
    let fake: string;
    let tools: string;

    const read = (file: string) => readFileSync(file, 'utf8');
    const calls = () =>
      existsSync(join(fake, 'calls.log'))
        ? read(join(fake, 'calls.log')).split('\n').filter(Boolean)
        : [];
    const path = (...parts: string[]) => join(root, ...parts);
    const modulesConf = () => path('etc/modules-load.d/cdwr-watchdog.conf');
    const watchdogConf = () =>
      path('etc/systemd/system.conf.d/cdwr-watchdog.conf');
    const journalConf = () =>
      path('etc/systemd/journald.conf.d/cdwr-persistent.conf');

    const run = (env: Record<string, string> | null = null) =>
      spawnSync('bash', [SCRIPT], {
        env: {
          PATH: process.env['PATH'] ?? '',
          FAKE_DIR: fake,
          ...(env ?? { NUC_CONFIG_ROOT: root, NUC_CONFIG_TOOLS: tools })
        },
        encoding: 'utf8'
      });

    const withWatchdog = () => {
      mkdirSync(path('dev'), { recursive: true });
      writeFileSync(path('dev/watchdog0'), '');
    };

    beforeEach(() => {
      const base = mkdtempSync(join(tmpdir(), 'nuc-host-config-sh-'));
      root = join(base, 'root');
      fake = join(base, 'fake');
      tools = join(base, 'tools');
      mkdirSync(root);
      mkdirSync(fake);
      mkdirSync(tools);
      for (const name of ['modprobe', 'systemctl']) {
        writeFileSync(join(tools, name), stub(name), { mode: 0o755 });
      }
    });
    afterEach(() => rmSync(join(root, '..'), { recursive: true, force: true }));

    describe('with a hardware watchdog', () => {
      beforeEach(withWatchdog);

      it('writes the drop-ins and the folders on the first run', () => {
        const result = run();
        expect(result.status).toBe(0);

        expect(read(modulesConf()).split('\n')).toContain('iTCO_wdt');
        expect(read(watchdogConf()).split('\n')).toContain(
          'RuntimeWatchdogSec=2min'
        );
        const journal = read(journalConf()).split('\n');
        expect(journal).toContain('Storage=persistent');
        expect(journal).toContain('SyncIntervalSec=30s');
        expect(existsSync(path('var/log/journal'))).toBe(true);
        expect(existsSync(path('var/lib/cdwr-nuc/snapshots'))).toBe(true);

        expect(calls()).toEqual([
          'systemctl daemon-reexec',
          'systemctl restart systemd-journald'
        ]);
      });

      it('changes nothing and calls nothing on a second run', () => {
        run();
        rmSync(join(fake, 'calls.log'));
        const result = run();
        expect(result.status).toBe(0);
        expect(calls()).toEqual([]);
        expect(result.stdout).not.toContain('wrote');
      });

      it('puts a hand-edited journald drop-in back and restarts only journald', () => {
        run();
        rmSync(join(fake, 'calls.log'));
        writeFileSync(journalConf(), '[Journal]\nStorage=volatile\n');
        const result = run();
        expect(result.status).toBe(0);
        expect(read(journalConf()).split('\n')).toContain('Storage=persistent');
        expect(calls()).toEqual(['systemctl restart systemd-journald']);
      });
    });

    describe('without a hardware watchdog', () => {
      it('loads the driver, writes no watchdog drop-in and says so', () => {
        const result = run();
        expect(result.status).toBe(0);
        expect(calls()).toEqual([
          'modprobe iTCO_wdt',
          'systemctl restart systemd-journald'
        ]);
        expect(existsSync(watchdogConf())).toBe(false);
        expect(result.stdout).toContain('no hardware watchdog');
      });

      it('removes a watchdog drop-in left behind and re-executes systemd', () => {
        mkdirSync(path('etc/systemd/system.conf.d'), { recursive: true });
        writeFileSync(watchdogConf(), '[Manager]\nRuntimeWatchdogSec=2min\n');
        const result = run();
        expect(result.status).toBe(0);
        expect(existsSync(watchdogConf())).toBe(false);
        expect(calls()).toContain('systemctl daemon-reexec');
        expect(result.stdout).toContain('removed');
      });
    });

    describe('the nuc-apply lock', () => {
      it('proceeds at once when there is no run directory', () => {
        const started = Date.now();
        const result = run();
        expect(result.status).toBe(0);
        expect(Date.now() - started).toBeLessThan(5000);
        expect(calls()).toContain('systemctl restart systemd-journald');
      });

      it.skipIf(!hasFlock)(
        'waits for a held lock, then runs and leaves it free',
        async () => {
          mkdirSync(path('run'), { recursive: true });
          const lock = path('run/nuc-apply.lock');
          const holdSeconds = 2;
          const holder = spawn(
            'flock',
            ['-x', lock, 'sleep', String(holdSeconds)],
            { stdio: 'ignore' }
          );
          // The holder has the lock once it is running
          await new Promise((resolve) => setTimeout(resolve, 500));
          const started = Date.now();
          const result = run();
          const waited = Date.now() - started;
          holder.kill();
          expect(result.status).toBe(0);
          expect(waited).toBeGreaterThanOrEqual(1000);
          expect(calls()).toContain('systemctl restart systemd-journald');
          // Released at once: a later lock without waiting succeeds
          expect(spawnSync('flock', ['-n', '-x', lock, 'true']).status).toBe(0);
        }
      );
    });

    it('exits non-zero and calls nothing without NUC_CONFIG_ROOT', () => {
      const result = run({});
      expect(result.status).not.toBe(0);
      expect(calls()).toEqual([]);
    });
  }
);
