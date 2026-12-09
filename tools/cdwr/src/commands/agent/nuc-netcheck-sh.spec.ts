import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL('../../../../../apps/agent-host/nuc/nuc-netcheck.sh', import.meta.url)
);

// The script prunes with mapfile, which bash 3.2 (macOS) lacks
const hasBash =
  spawnSync('bash', ['-c', 'mapfile -t a < /dev/null']).status === 0;
const hasGnuDate =
  spawnSync('date', ['-u', '-d', '@0', '+%Y']).stdout?.toString().trim() ===
  '1970';
// As root the script ignores every override and would act on the real host
const isRoot = process.getuid?.() === 0;

const LOG = '"$FAKE_DIR/calls.log"';

// Logs its name and arguments, one line per call, and prints its name
const stub = (name: string, body = '') => `#!/bin/bash
echo "${name} $*" >> ${LOG}
${body}
exit 0
`;

const STUBS: Record<string, string> = {
  resolvectl: `#!/bin/bash
echo "resolvectl $*" >> ${LOG}
if [ "$1" = status ]; then echo "resolvectl-status-output"; exit 0; fi
[ -e "$FAKE_DIR/dns-up" ]
`,
  curl: `#!/bin/bash
echo "curl $*" >> ${LOG}
if [ -e "$FAKE_DIR/https-code" ]; then cat "$FAKE_DIR/https-code"; exit 0; fi
printf 000
exit 7
`,
  'systemd-run': stub('systemd-run'),
  // Refuses a reboot when the test asks for it
  systemctl: stub(
    'systemctl',
    '[ "$1" = reboot ] && [ -e "$FAKE_DIR/reboot-refuse" ] && exit 1'
  ),
  networkctl: stub('networkctl'),
  journalctl: stub('journalctl', 'echo "journalctl-output"'),
  ip: stub('ip', 'echo "ip-output"'),
  // Hangs, as a wedged card would, when the test asks for it
  ethtool: stub('ethtool', '[ ! -e "$FAKE_DIR/ethtool-hang" ] || sleep 600')
};

describe.skipIf(!hasBash || !hasGnuDate || isRoot)(
  'nuc-netcheck.sh',
  { timeout: 30_000 },
  () => {
    requireTools('jq');
    let base: string;
    let dir: string;
    let fake: string;
    let tools: string;

    const T0 = 1_800_000_000;

    const read = (file: string) => readFileSync(file, 'utf8');
    const calls = () =>
      existsSync(join(fake, 'calls.log'))
        ? read(join(fake, 'calls.log')).split('\n').filter(Boolean)
        : [];
    const callsTo = (name: string) =>
      calls().filter((l) => l.startsWith(`${name} `));
    const state = () =>
      JSON.parse(read(join(dir, 'netcheck.json'))) as Record<string, unknown>;
    const snapshots = () =>
      existsSync(join(dir, 'snapshots'))
        ? readdirSync(join(dir, 'snapshots')).sort()
        : [];

    const dnsUp = () => writeFileSync(join(fake, 'dns-up'), '');

    const run = (
      at: number,
      args: string[] = [],
      env?: Record<string, string>
    ) =>
      spawnSync('bash', [SCRIPT, ...args], {
        env: {
          PATH: process.env['PATH'] ?? '',
          FAKE_DIR: fake,
          ...(env ?? {
            NUC_NETCHECK_DIR: dir,
            NUC_NETCHECK_TOOLS: tools,
            NUC_NETCHECK_NOW: String(at),
            NUC_NETCHECK_SELF: SCRIPT,
            NUC_NETCHECK_BOOT_ID_FILE: join(base, 'boot_id')
          })
        },
        encoding: 'utf8'
      });

    // Down at T0, then a tick at T0 + 600 that snapshots and restarts
    const downUntilRestart = () => {
      run(T0);
      return run(T0 + 600);
    };

    beforeEach(() => {
      base = mkdtempSync(join(tmpdir(), 'nuc-netcheck-sh-'));
      dir = join(base, 'state');
      fake = join(base, 'fake');
      tools = join(base, 'tools');
      mkdirSync(dir);
      mkdirSync(fake);
      mkdirSync(tools);
      writeFileSync(join(base, 'boot_id'), 'boot-1234\n');
      for (const [name, body] of Object.entries(STUBS)) {
        writeFileSync(join(tools, name), body, { mode: 0o755 });
      }
    });
    afterEach(() => {
      // A test may have made the state folder read-only
      if (existsSync(dir)) chmodSync(dir, 0o755);
      rmSync(base, { recursive: true, force: true });
    });

    describe('while the network is up', () => {
      it('changes no state and calls nothing but the DNS probe', () => {
        dnsUp();
        const result = run(T0);
        expect(result.status).toBe(0);
        expect(result.stdout).toBe('');
        expect(existsSync(join(dir, 'netcheck.json'))).toBe(false);
        expect(calls()).toHaveLength(1);
        expect(callsTo('resolvectl')).toHaveLength(1);
      });

      it('counts any HTTP answer as up even when DNS fails', () => {
        writeFileSync(join(fake, 'https-code'), '404');
        const result = run(T0);
        expect(result.status).toBe(0);
        expect(existsSync(join(dir, 'netcheck.json'))).toBe(false);
        expect(callsTo('systemd-run')).toEqual([]);
      });
    });

    describe('when both probes fail', () => {
      it('marks the outage, then waits for 600 s', () => {
        run(T0);
        expect(state()).toEqual({ downSince: T0 });
        const result = run(T0 + 599);
        expect(result.status).toBe(0);
        expect(state()).toEqual({ downSince: T0 });
        expect(callsTo('systemd-run')).toEqual([]);
      });

      it('snapshots and restarts through two transient units at 600 s, no reboot', () => {
        const result = downUntilRestart();
        expect(result.status).toBe(0);

        const files = snapshots();
        // The stub systemd-run never runs the snapshot, so no file exists yet
        expect(files).toEqual([]);
        const file = state()['snapshot'] as string;
        expect(file).toMatch(
          new RegExp(`^${join(dir, 'snapshots')}/[0-9TZ]+\\.txt$`)
        );
        expect(state()).toMatchObject({ downSince: T0, restartAt: T0 + 600 });

        const runs = callsTo('systemd-run');
        expect(runs).toHaveLength(2);
        expect(runs[0]).toContain(`--unit=cdwr-netcheck-snapshot-${T0 + 600}`);
        expect(runs[0]).not.toContain('--on-active');
        expect(runs[0]?.endsWith(`${SCRIPT} snapshot ${file}`)).toBe(true);
        expect(runs[1]).toContain(`--unit=cdwr-netcheck-restart-${T0 + 600}`);
        expect(runs[1]).toContain('--on-active=15s');
        expect(runs[1]?.endsWith(`${SCRIPT} restart`)).toBe(true);
        expect(callsTo('systemctl')).toEqual([]);
      });

      it('starts no further unit within 300 s of the restart', () => {
        downUntilRestart();
        for (const at of [T0 + 660, T0 + 700, T0 + 899]) {
          expect(run(at).status).toBe(0);
        }
        expect(callsTo('systemd-run')).toHaveLength(2);
        expect(callsTo('systemctl')).toEqual([]);
      });

      it('writes last-reboot.json, syncs the journal and reboots 300 s after the restart', () => {
        downUntilRestart();
        const file = state()['snapshot'] as string;
        const result = run(T0 + 900);
        expect(result.status).toBe(0);

        expect(
          JSON.parse(read(join(dir, 'last-reboot.json'))) as unknown
        ).toMatchObject({
          reason: 'network',
          snapshot: file,
          bootId: 'boot-1234'
        });
        expect(state()).toEqual({
          lastRebootAt: T0 + 900,
          rebootedUnseen: true
        });

        const all = calls();
        const sync = all.indexOf('journalctl --sync');
        const reboot = all.indexOf('systemctl reboot');
        expect(sync).toBeGreaterThan(-1);
        expect(reboot).toBeGreaterThan(sync);
      });

      it('clears the outage when the network comes back after the restart', () => {
        downUntilRestart();
        dnsUp();
        const result = run(T0 + 700);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('back');
        const s = state();
        for (const key of [
          'downSince',
          'snapshot',
          'restartAt',
          'rebootSkipped'
        ]) {
          expect(s).not.toHaveProperty(key);
        }
        expect(callsTo('systemctl')).toEqual([]);
        expect(existsSync(join(dir, 'last-reboot.json'))).toBe(false);
      });

      it('does not reboot within an hour of the last reboot once the network was seen, and says so once', () => {
        downUntilRestart();
        run(T0 + 900); // reboots
        const L = T0 + 900;
        dnsUp();
        run(L + 50); // up again
        rmSync(join(fake, 'dns-up'));
        rmSync(join(fake, 'calls.log'));

        run(L + 100); // down again
        run(L + 700); // snapshot + restart
        expect(callsTo('systemd-run')).toHaveLength(2);

        const skipped = run(L + 1000);
        expect(skipped.status).toBe(0);
        expect(skipped.stdout).toContain('not rebooting within the hour');
        expect(callsTo('systemctl')).toEqual([]);

        const again = run(L + 1060);
        expect(again.stdout).toBe('');
        expect(callsTo('systemctl')).toEqual([]);
        expect(state()).toMatchObject({ lastRebootAt: L, rebootSkipped: true });
      });

      it('saves the reboot state before it reboots', () => {
        downUntilRestart();
        run(T0 + 900);
        expect(state()).toEqual({
          lastRebootAt: T0 + 900,
          rebootedUnseen: true
        });
        expect(callsTo('systemctl')).toEqual(['systemctl reboot']);
      });

      it('does not reboot when the state could not be saved', () => {
        downUntilRestart();
        chmodSync(dir, 0o555);
        const result = run(T0 + 900);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(
          'the state could not be saved: not rebooting'
        );
        expect(callsTo('systemctl')).toEqual([]);
        expect(existsSync(join(dir, 'last-reboot.json'))).toBe(false);
      });

      it('starts no snapshot or restart when the state could not be saved', () => {
        run(T0);
        chmodSync(dir, 0o555);
        const result = run(T0 + 600);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(
          'the state could not be saved: no snapshot or restart'
        );
        expect(callsTo('systemd-run')).toEqual([]);
      });

      it('does not reboot again after a reboot until the network has been seen up', () => {
        downUntilRestart();
        run(T0 + 900); // reboots
        const L = T0 + 900;
        rmSync(join(fake, 'calls.log'));

        // A new outage, well past the restart + 300 s and more than an hour later
        run(L + 4000);
        run(L + 4600); // snapshot + restart
        const skipped = run(L + 4900);
        expect(skipped.status).toBe(0);
        expect(skipped.stdout).toContain(
          'a reboot did not bring the network back'
        );
        expect(callsTo('systemctl')).toEqual([]);
        expect(run(L + 5000).stdout).toBe('');
        expect(callsTo('systemctl')).toEqual([]);

        // Seen up: rebootedUnseen goes, lastRebootAt stays
        dnsUp();
        const up = run(L + 5100);
        expect(up.status).toBe(0);
        expect(state()).toEqual({ lastRebootAt: L });
        rmSync(join(fake, 'dns-up'));

        // A later outage may reboot again
        run(L + 6000);
        run(L + 6600);
        run(L + 6900);
        expect(callsTo('systemctl')).toEqual(['systemctl reboot']);
        expect(state()).toEqual({
          lastRebootAt: L + 6900,
          rebootedUnseen: true
        });
      });

      it('clears rebootedUnseen on an up tick even without an outage in the state', () => {
        downUntilRestart();
        run(T0 + 900); // reboots, the state has no downSince
        dnsUp();
        expect(run(T0 + 1000).status).toBe(0);
        expect(state()).toEqual({ lastRebootAt: T0 + 900 });
      });

      it('leaves no trace of a reboot that was refused', () => {
        downUntilRestart();
        writeFileSync(join(fake, 'reboot-refuse'), '');
        const result = run(T0 + 900);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('the reboot was refused');
        expect(callsTo('systemctl')).toEqual(['systemctl reboot']);
        expect(existsSync(join(dir, 'last-reboot.json'))).toBe(false);
        const s = state();
        expect(s).not.toHaveProperty('lastRebootAt');
        expect(s).not.toHaveProperty('rebootedUnseen');
      });

      it.each([
        ['empty', ''],
        ['truncated', '{"downSince": 17'],
        ['not an object', '[1, 2]'],
        ['garbage', 'not json at all']
      ])('records downSince over a state file that is %s', (_name, content) => {
        writeFileSync(join(dir, 'netcheck.json'), content);
        const result = run(T0);
        expect(result.status).toBe(0);
        expect(state()).toEqual({ downSince: T0 });
      });

      it('starts the outage afresh when the clock went back, and never reboots', () => {
        writeFileSync(
          join(dir, 'netcheck.json'),
          JSON.stringify({ downSince: T0 + 1000 })
        );
        const result = run(T0);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('afresh');
        expect(state()).toEqual({ downSince: T0 });
        expect(callsTo('systemd-run')).toEqual([]);
        expect(callsTo('systemctl')).toEqual([]);
      });

      it('does not wait for a unit, even with a tool that hangs', () => {
        writeFileSync(join(fake, 'ethtool-hang'), '');
        run(T0);
        const started = Date.now();
        const result = run(T0 + 600);
        expect(result.status).toBe(0);
        expect(Date.now() - started).toBeLessThan(5000);
        expect(callsTo('ethtool')).toEqual([]);
      });

      it('keeps the newest 19 of 25 old snapshots to make room', () => {
        const snaps = join(dir, 'snapshots');
        mkdirSync(snaps);
        const names = Array.from(
          { length: 25 },
          (_, i) => `20260101T0000${String(i).padStart(2, '0')}Z.txt`
        );
        for (const n of names) writeFileSync(join(snaps, n), '');
        downUntilRestart();
        expect(snapshots()).toEqual(names.slice(6));
        expect(snapshots()).toHaveLength(19);
      });
    });

    describe('subcommand snapshot', () => {
      it('writes its sections in order', () => {
        const file = join(base, 'out.txt');
        const result = run(T0, ['snapshot', file]);
        expect(result.status).toBe(0);
        const text = read(file);
        const headings = [
          '## ip addr',
          '## ip route',
          '## resolvectl status',
          '## kernel, last 50 lines',
          '## ethtool enp88s0',
          '## ethtool -S enp88s0'
        ];
        const at = headings.map((h) => text.indexOf(h));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
      });
    });

    describe('subcommand restart', () => {
      it('cycles the link, then restarts resolved, in order', () => {
        const result = run(T0, ['restart']);
        expect(result.status).toBe(0);
        expect(calls()).toEqual([
          'networkctl down enp88s0',
          'networkctl up enp88s0',
          'networkctl reconfigure enp88s0',
          'systemctl restart systemd-resolved'
        ]);
      });
    });

    it('exits non-zero and calls nothing without its directory and tools', () => {
      const result = run(T0, [], {});
      expect(result.status).not.toBe(0);
      expect(calls()).toEqual([]);
    });
  }
);
