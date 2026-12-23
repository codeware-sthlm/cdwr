import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL('../../../agent-queue/session.sh', import.meta.url)
);

/** What register prints to a session without the app identity */
const REFUSAL = [
  'not registered: no codeware-agent identity',
  '  cdwr agent attend          take the next ticket in the queue',
  '  cdwr agent attend COD-n    work the ticket you name',
  'Without a session the scheduler keeps planning and implementing labelled tickets on its own.',
  ''
].join('\n');

// A session without the app's identity stops at gate:identity before its PR, so it never registers
describe('session.sh register', () => {
  requireTools('zsh');

  const run = (name?: string) => {
    const { GIT_AUTHOR_NAME: _, ...env } = process.env;
    if (name !== undefined) env['GIT_AUTHOR_NAME'] = name;
    return spawnSync('zsh', [SCRIPT, 'register'], { env, encoding: 'utf8' });
  };

  it('registers a session with the app identity', () => {
    expect(run('codeware-agent[bot]')).toMatchObject({
      status: 0,
      stdout: 'registered work-queue session\n'
    });
  });

  it.each([[undefined], [''], ['Håkan Ströberg']])(
    'refuses without it (%j)',
    (name) => {
      const result = run(name);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe(REFUSAL);
      expect(result.stdout).not.toContain('registered work-queue session');
    }
  );
});

describe('session.sh id', () => {
  requireTools('zsh');

  let dir: string;

  const run = () =>
    spawnSync('zsh', [SCRIPT, 'id'], {
      env: { ...process.env, AGENT_QUEUE_SESSIONS: dir },
      encoding: 'utf8'
    });
  const write = (id: string, over: Record<string, unknown> = {}) =>
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({
        id,
        pid: process.pid,
        state: 'working',
        lastSeen: '2026-10-11T10:00:00Z',
        ...over
      })
    );

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'session-sh-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('prints the id of the session whose pid is an ancestor', () => {
    write('mine');
    write('other', { pid: 1 });
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('mine\n');
  });

  it('skips an ended session', () => {
    write('gone', { state: 'ended' });
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  });

  it('exits 1 when none is registered', () => {
    write('other', { pid: 1 });
    expect(run()).toMatchObject({ status: 1, stdout: '' });
  });

  it('refuses an id with a character outside the id set', () => {
    write('bad id', { id: 'bad id' });
    expect(run()).toMatchObject({ status: 1, stdout: '' });
  });

  it('exits 1 without a sessions directory', () => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    rmSync(dir, { recursive: true });
    expect(run()).toMatchObject({ status: 1, stdout: '' });
  });
});
