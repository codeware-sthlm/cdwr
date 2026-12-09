import { spawnSync } from 'node:child_process';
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
    '../../../../../apps/agent-host/nuc/nuc-boot-report.sh',
    import.meta.url
  )
);

const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;
const isRoot = process.getuid?.() === 0;

// --list-boots prints boots.json; -b <id> prints the tail-<id> file, nothing when there is none
const FAKE_JOURNALCTL = `#!/bin/bash
d="$FAKE_DIR"
echo "$*" >> "$d/journalctl.log"
if [ "$1" = --list-boots ]; then
  [ -e "$d/boots-fail" ] && exit 1
  cat "$d/boots.json"
  exit 0
fi
if [ "$1" = -b ]; then
  cat "$d/tail-$2" 2>/dev/null
  exit 0
fi
exit 1
`;

// docker exec -i cdwr-agent <secrets.sh> <gate> nuc-boot: keeps the body, fails when told to
const FAKE_DOCKER = `#!/bin/bash
d="$FAKE_DIR"
echo "$*" >> "$d/docker.log"
cat > "$d/docker.in"
[ ! -e "$d/docker-fail" ] || exit 1
exit 0
`;

const CURRENT = '11111111-2222-3333-4444-555555555555';
const PREVIOUS = 'a'.repeat(32);
const BOOT_AT = 1_800_000_000;
const PREVIOUS_END = BOOT_AT - 120;

const SHUTDOWN_TAIL =
  'Stopping foo\nReached target Reboot.\nsystemd-shutdown[1]: x\n';
const CRASH_TAIL = 'sshd: session opened\nkernel: eth0 link up\n';

describe.skipIf(!hasBash || isRoot)(
  'nuc-boot-report.sh',
  { timeout: 20_000 },
  () => {
    requireTools('jq');
    let root: string;
    let dir: string;
    let fake: string;

    const read = (file: string) => readFileSync(file, 'utf8');
    const lines = (file: string) =>
      existsSync(file) ? read(file).split('\n').filter(Boolean) : [];
    const sent = () => JSON.parse(read(join(fake, 'docker.in'))) as unknown;
    const dockerCalls = () => lines(join(fake, 'docker.log'));
    const state = () =>
      JSON.parse(read(join(dir, 'boot-report.json'))) as unknown;

    const boots = (withPrevious = true) =>
      writeFileSync(
        join(fake, 'boots.json'),
        JSON.stringify([
          ...(withPrevious
            ? [
                {
                  index: -1,
                  boot_id: PREVIOUS,
                  first_entry: (PREVIOUS_END - 3600) * 1e6,
                  last_entry: PREVIOUS_END * 1e6
                }
              ]
            : []),
          {
            index: 0,
            boot_id: CURRENT.replaceAll('-', ''),
            first_entry: BOOT_AT * 1e6,
            last_entry: (BOOT_AT + 60) * 1e6
          }
        ])
      );
    const tail = (text: string) =>
      writeFileSync(join(fake, `tail-${PREVIOUS}`), text);
    const watchdogStatus = (value: string) => {
      mkdirSync(join(dir, 'watchdog0'), { recursive: true });
      writeFileSync(join(dir, 'watchdog0', 'bootstatus'), `${value}\n`);
    };
    const lastReboot = (bootId: string) =>
      writeFileSync(
        join(dir, 'last-reboot.json'),
        JSON.stringify({
          reason: 'network',
          at: '2026-01-01T00:00:00Z',
          snapshot: '/var/lib/cdwr-nuc/snapshots/x.txt',
          bootId
        })
      );

    const tick = () =>
      spawnSync('bash', [SCRIPT], {
        env: {
          PATH: process.env['PATH'] ?? '',
          HOME: root,
          FAKE_DIR: fake,
          NUC_BOOT_DIR: dir,
          NUC_BOOT_TOOLS: join(root, 'bin'),
          NUC_BOOT_ID_FILE: join(dir, 'boot_id')
        },
        encoding: 'utf8'
      });

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'nuc-boot-report-sh-'));
      dir = join(root, 'state');
      fake = join(root, 'fake');
      const bin = join(root, 'bin');
      mkdirSync(dir);
      mkdirSync(fake);
      mkdirSync(bin);
      writeFileSync(join(bin, 'journalctl'), FAKE_JOURNALCTL, { mode: 0o755 });
      writeFileSync(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
      writeFileSync(join(dir, 'boot_id'), `${CURRENT}\n`);
      boots();
      tail(SHUTDOWN_TAIL);
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    describe('the reason', () => {
      it('is network when last-reboot.json names the previous boot', () => {
        lastReboot(
          `${PREVIOUS.slice(0, 8)}-${PREVIOUS.slice(8, 12)}-${PREVIOUS.slice(12)}`
        );
        tail(CRASH_TAIL);
        expect(tick().status).toBe(0);
        expect(sent()).toMatchObject({
          reason: 'network',
          snapshot: '/var/lib/cdwr-nuc/snapshots/x.txt'
        });
      });

      it('is not network when last-reboot.json names another boot', () => {
        lastReboot('f'.repeat(32));
        expect(tick().status).toBe(0);
        expect(sent()).toMatchObject({ reason: 'clean', snapshot: null });
      });

      it.each(['32', '0x20', '33'])(
        'is watchdog when bootstatus is %s',
        (value) => {
          watchdogStatus(value);
          tail(CRASH_TAIL);
          tick();
          expect(sent()).toMatchObject({ reason: 'watchdog' });
        }
      );

      it.each(['0', '1', '0x8'])(
        'ignores bootstatus %s without the card reset bit',
        (value) => {
          watchdogStatus(value);
          tick();
          expect(sent()).toMatchObject({ reason: 'clean' });
        }
      );

      it('is unclean when the previous journal ends without a shutdown', () => {
        tail(CRASH_TAIL);
        tick();
        expect(sent()).toMatchObject({ reason: 'unclean' });
      });

      it.each([
        'Journal stopped',
        'Reached target Reboot.',
        'Reached target Power-Off.',
        'Reached target Shutdown.'
      ])('is clean when the previous journal shows %s', (line) => {
        tail(`${CRASH_TAIL}${line}\n`);
        tick();
        expect(sent()).toMatchObject({ reason: 'clean' });
      });

      it.each([
        'myapp: Shutting down worker pool',
        'systemd-shutdown[1]: Syncing filesystems'
      ])('is unclean when the previous journal shows only %s', (line) => {
        tail(`${CRASH_TAIL}${line}\n`);
        tick();
        expect(sent()).toMatchObject({ reason: 'unclean' });
      });

      it('is unknown without a previous boot, and still reports', () => {
        boots(false);
        expect(tick().status).toBe(0);
        expect(sent()).toMatchObject({
          reason: 'unknown',
          previousBootId: null,
          previousEndedAt: null
        });
      });

      it('puts the network before the watchdog', () => {
        lastReboot(PREVIOUS);
        watchdogStatus('32');
        tick();
        expect(sent()).toMatchObject({ reason: 'network' });
      });
    });

    describe('the report', () => {
      it('goes to deploy-gate.sh nuc-boot in the container, as JSON on stdin', () => {
        mkdirSync(join(dir, 'watchdog0'), { recursive: true });
        writeFileSync(join(dir, 'dev-watchdog0'), '');
        tick();
        expect(dockerCalls()).toEqual([
          'exec -i cdwr-agent /opt/agent-host/secrets.sh /opt/agent-queue/deploy-gate.sh nuc-boot'
        ]);
        expect(sent()).toEqual({
          bootId: CURRENT,
          bootAt: new Date(BOOT_AT * 1000).toISOString().replace('.000', ''),
          previousBootId: PREVIOUS,
          previousEndedAt: new Date(PREVIOUS_END * 1000)
            .toISOString()
            .replace('.000', ''),
          reason: 'clean',
          snapshot: null,
          watchdog: true
        });
      });

      it('says watchdog false without the device', () => {
        tick();
        expect(sent()).toMatchObject({ watchdog: false });
      });
    });

    describe('recording', () => {
      it('marks the boot recorded and does nothing on the next tick', () => {
        tick();
        expect(state()).toEqual({ bootId: CURRENT, recorded: true });
        const result = tick();
        expect(result.status).toBe(0);
        expect(dockerCalls()).toHaveLength(1);
        expect(lines(join(fake, 'journalctl.log'))).toHaveLength(2);
      });

      it('reports again on a new boot id', () => {
        tick();
        writeFileSync(join(dir, 'boot_id'), `${'9'.repeat(8)}-0000\n`);
        tick();
        expect(dockerCalls()).toHaveLength(2);
        expect(state()).toEqual({
          bootId: `${'9'.repeat(8)}-0000`,
          recorded: true
        });
      });

      it('leaves the boot unrecorded when the container is down, and retries', () => {
        writeFileSync(join(fake, 'docker-fail'), '');
        const result = tick();
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('trying on the next tick');
        expect(existsSync(join(dir, 'boot-report.json'))).toBe(false);

        rmSync(join(fake, 'docker-fail'));
        tick();
        expect(dockerCalls()).toHaveLength(2);
        expect(state()).toEqual({ bootId: CURRENT, recorded: true });
      });

      it('fails without calling the container when the boots cannot be listed', () => {
        writeFileSync(join(fake, 'boots-fail'), '');
        expect(tick().status).toBe(1);
        expect(dockerCalls()).toHaveLength(0);
      });
    });
  }
);
