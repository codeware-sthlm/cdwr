import {
  CONTAINER,
  IMPLEMENT_LOCK,
  PAUSED,
  RUN_LOCK,
  assertHost,
  assertTag,
  clearHold,
  headShaOf,
  holdFor,
  isExecutable,
  isPid,
  isRunning,
  keepPrevious,
  lockFile,
  lockOld,
  lockPid,
  parseDeskTag,
  parseImageEnv,
  parseReport,
  parseRunning,
  pathExists,
  pause,
  pidAlive,
  pidIsWait,
  pull,
  readImageEnv,
  recordDeploy,
  report,
  restart,
  sessionState,
  tagFromSha,
  ticketOfKey,
  unpause,
  up,
  uploadCompose,
  vaultHash,
  waitPlan,
  writeHold,
  writeTag
} from './deploy.logic';

describe('previous files and hold', () => {
  const run = (r: { args: string[] }) => r.args.slice(3).join(' ');

  it('reads image.env and parses its tag', () => {
    expect(run(readImageEnv('nuc'))).toBe('cat /opt/cdwr-agent/image.env');
    expect(parseImageEnv('AGENT_IMAGE_TAG=sha-abcdef0\n')).toBe('sha-abcdef0');
    expect(parseImageEnv('# x\nAGENT_IMAGE_TAG=main\nOTHER=1\n')).toBe('main');
    expect(parseImageEnv('AGENT_IMAGE_TAG=latest\n')).toBeUndefined();
    expect(parseImageEnv('')).toBeUndefined();
  });

  it('parses the desk tag the self-deploy pinned', () => {
    const env = 'AGENT_IMAGE_TAG=sha-abcdef0\nDESK_IMAGE_TAG=sha-1234567\n';
    expect(parseDeskTag(env)).toBe('sha-1234567');
    expect(parseImageEnv(env)).toBe('sha-abcdef0');
    expect(parseDeskTag('DESK_IMAGE_TAG=main\n')).toBe('main');
    expect(parseDeskTag('AGENT_IMAGE_TAG=sha-abcdef0\n')).toBeUndefined();
    expect(parseDeskTag('DESK_IMAGE_TAG=latest\n')).toBeUndefined();
  });

  it('writes the agent tag and keeps a pinned desk tag', () => {
    expect(writeTag('nuc', 'sha-7a1466a', 'sha-1234567').input).toBe(
      'AGENT_IMAGE_TAG=sha-7a1466a\nDESK_IMAGE_TAG=sha-1234567\n'
    );
    expect(writeTag('nuc', 'sha-7a1466a', undefined).input).toBe(
      'AGENT_IMAGE_TAG=sha-7a1466a\n'
    );
    expect(() => writeTag('nuc', 'sha-7a1466a', 'latest')).toThrow(
      'Not an image tag'
    );
  });

  it('copies both files beside themselves', () => {
    expect(keepPrevious('nuc').map(run)).toEqual([
      'cp -f /opt/cdwr-agent/image.env /opt/cdwr-agent/image.env.previous',
      'cp -f /opt/cdwr-agent/compose.yaml /opt/cdwr-agent/compose.yaml.previous'
    ]);
  });

  it('writes and clears the hold', () => {
    const hold = writeHold('nuc', 'sha-abcdef0');
    expect(run(hold)).toBe('tee /opt/cdwr-agent/hold');
    expect(hold.input).toBe('sha-abcdef0\n');
    expect(() => writeHold('nuc', 'x y')).toThrow();
    expect(run(clearHold('nuc'))).toBe('rm -f /opt/cdwr-agent/hold');
  });

  it('holds the newest build only when another tag is deployed', () => {
    expect(holdFor('sha-1111111', 'sha-2222222')).toEqual({
      kind: 'hold',
      tag: 'sha-2222222'
    });
    expect(holdFor('sha-2222222', 'sha-2222222')).toEqual({ kind: 'clear' });
    expect(holdFor('main', null)).toEqual({ kind: 'none' });
  });

  it('records a deploy as JSON on stdin', () => {
    const body = {
      tag: 'sha-2222222',
      previous: null,
      at: '2026-01-01T00:00:00Z',
      by: 'mac',
      phase: 'ok',
      reason: null,
      failed: null
    };
    const r = recordDeploy('nuc', body);
    expect(run(r)).toBe(
      'docker exec -i cdwr-agent /opt/agent-queue/deploy-gate.sh record'
    );
    expect(JSON.parse(r.input ?? '')).toEqual(body);
    expect(run(isExecutable('nuc', '/opt/agent-queue/deploy-gate.sh'))).toBe(
      'docker exec cdwr-agent test -x /opt/agent-queue/deploy-gate.sh'
    );
  });
});

const composeArgs = [
  'docker',
  'compose',
  '--project-directory',
  '/opt/cdwr-agent',
  '-f',
  '/opt/cdwr-agent/compose.yaml',
  '--env-file',
  '/opt/cdwr-agent/image.env'
];

describe('tagFromSha', () => {
  it('keeps the first seven characters', () => {
    expect(tagFromSha('7A1466A5c0ffee0123456789abcdef0123456789')).toBe(
      'sha-7a1466a'
    );
  });

  it('rejects what is not a sha', () => {
    expect(() => tagFromSha('main')).toThrow('Not a commit sha');
    expect(() => tagFromSha('abc12')).toThrow('Not a commit sha');
  });
});

describe('assertTag', () => {
  it.each(['sha-7a1466a', 'main'])('accepts %s', (tag) => {
    expect(assertTag(tag)).toBe(tag);
  });

  it.each(['latest', 'sha-7a1466', 'sha-7a1466ab', 'sha-ZZZZZZZ', 'main '])(
    'rejects %j',
    (tag) => {
      expect(() => assertTag(tag)).toThrow('Not an image tag');
    }
  );
});

describe('assertHost', () => {
  it('accepts a tailscale name or user@host', () => {
    expect(assertHost('nuc')).toBe('nuc');
    expect(assertHost('cdwr@nuc.tail1234.ts.net')).toBe(
      'cdwr@nuc.tail1234.ts.net'
    );
  });

  it('rejects an option or a shell word', () => {
    expect(() => assertHost('-oProxyCommand=x')).toThrow('Not a host name');
    expect(() => assertHost('nuc; rm')).toThrow('Not a host name');
  });
});

describe('remote commands', () => {
  it('uploads the compose file on stdin', () => {
    expect(uploadCompose('nuc', 'services: {}\n')).toEqual({
      args: [
        '-o',
        'BatchMode=yes',
        'nuc',
        'tee',
        '/opt/cdwr-agent/compose.yaml'
      ],
      input: 'services: {}\n'
    });
  });

  it('writes the tag on stdin and rejects a bad one', () => {
    expect(writeTag('nuc', 'sha-7a1466a')).toEqual({
      args: ['-o', 'BatchMode=yes', 'nuc', 'tee', '/opt/cdwr-agent/image.env'],
      input: 'AGENT_IMAGE_TAG=sha-7a1466a\n'
    });
    expect(() => writeTag('nuc', 'latest')).toThrow('Not an image tag');
  });

  it('asks whether the container runs', () => {
    expect(isRunning('nuc').args.slice(2)).toEqual([
      'nuc',
      'docker',
      'inspect',
      '-f',
      '{{.State.Running}}',
      CONTAINER
    ]);
  });

  it('pauses and unpauses inside the container', () => {
    expect(pause('nuc').args.slice(3)).toEqual([
      'docker',
      'exec',
      CONTAINER,
      'touch',
      PAUSED
    ]);
    expect(unpause('nuc').args.slice(3)).toEqual([
      'docker',
      'exec',
      CONTAINER,
      'rm',
      '-f',
      PAUSED
    ]);
  });

  it('tests each lock with its own call', () => {
    expect(RUN_LOCK).toBe('/home/agent/.cdwr/agent-queue/lock');
    expect(pathExists('nuc', IMPLEMENT_LOCK).args.slice(3)).toEqual([
      'docker',
      'exec',
      CONTAINER,
      'test',
      '-e',
      '/home/agent/.cdwr/agent-queue/implement.lock'
    ]);
  });

  it('hashes the vault line through one quoted script', () => {
    const args = vaultHash('nuc', 'FLY_API_TOKEN').args;
    expect(args.slice(3, 8)).toEqual(['docker', 'exec', CONTAINER, 'sh', '-c']);
    expect(args).toHaveLength(9);
    expect(args[8]).toMatch(/^'.*FLY_API_TOKEN=.*'$/);
  });

  it('pulls and starts with the image env file', () => {
    expect(pull('nuc').args.slice(3)).toEqual([...composeArgs, 'pull']);
    expect(up('nuc').args.slice(3)).toEqual([...composeArgs, 'up', '-d']);
  });

  it('restarts the agent service', () => {
    expect(restart('nuc').args.slice(3)).toEqual([
      ...composeArgs,
      'restart',
      'agent'
    ]);
  });

  it('reports the image and state without a space in the format', () => {
    const format = report('nuc').args.at(-2);
    expect(format).toBe('{{.Image}}={{.State.Status}}');
    expect(format).not.toMatch(/\s/);
  });

  it('never puts a space in a word', () => {
    const all = [
      uploadCompose('nuc', ''),
      writeTag('nuc', 'main'),
      isRunning('nuc'),
      pause('nuc'),
      unpause('nuc'),
      pathExists('nuc', RUN_LOCK),
      lockPid('nuc', IMPLEMENT_LOCK),
      lockFile('nuc', IMPLEMENT_LOCK, 'key'),
      pidAlive('nuc', '4242'),
      pidIsWait('nuc', '4242'),
      lockOld('nuc', IMPLEMENT_LOCK),
      pull('nuc'),
      up('nuc'),
      report('nuc')
    ];
    for (const { args } of all) {
      for (const word of args) expect(word).not.toMatch(/\s/);
    }
  });
});

describe('pids', () => {
  it('accepts digits only', () => {
    expect(isPid('4242')).toBe(true);
    expect(isPid('')).toBe(false);
    expect(isPid('1; rm')).toBe(false);
    expect(() => pidAlive('nuc', '1 2')).toThrow();
    expect(() => pidIsWait('nuc', '1 2')).toThrow('Not a pid');
  });

  it('reads files in a lock directory', () => {
    const base = ['docker', 'exec', CONTAINER, 'cat'];
    expect(lockFile('nuc', IMPLEMENT_LOCK, 'key').args.slice(3)).toEqual([
      ...base,
      `${IMPLEMENT_LOCK}/key`
    ]);
    expect(lockPid('nuc', RUN_LOCK).args.slice(3)).toEqual([
      ...base,
      `${RUN_LOCK}/pid`
    ]);
  });

  it('asks whether a process is a wait.sh', () => {
    expect(pidIsWait('nuc', '4242').args.slice(3)).toEqual([
      'docker',
      'exec',
      CONTAINER,
      'grep',
      '-qa',
      'wait.sh',
      '/proc/4242/cmdline'
    ]);
  });
});

describe('ticketOfKey', () => {
  it('takes the ticket a launch key starts with', () => {
    expect(ticketOfKey('COD-752 answered')).toBe('COD-752');
    expect(ticketOfKey('COD-9')).toBe('COD-9');
  });

  it('gives nothing for another key', () => {
    expect(ticketOfKey('')).toBeUndefined();
    expect(ticketOfKey('review-backlog')).toBeUndefined();
    expect(ticketOfKey('COD-x answered')).toBeUndefined();
  });
});

describe('sessionState', () => {
  const base = {
    locked: true,
    alive: true,
    waitingAlive: true,
    waitingIsWait: true
  };

  it('is waiting only while a live wait.sh is polled', () => {
    expect(sessionState(base)).toBe('waiting');
    expect(sessionState({ ...base, waitingAlive: false })).toBe('working');
    expect(sessionState({ ...base, waitingIsWait: false })).toBe('working');
  });

  it('is none without a live lock', () => {
    expect(sessionState({ ...base, locked: false })).toBe('none');
    expect(sessionState({ ...base, alive: false })).toBe('none');
  });
});

describe('parsers', () => {
  it('reads the report', () => {
    expect(parseReport('sha256:abc123=running\n')).toEqual({
      image: 'sha256:abc123',
      state: 'running'
    });
    expect(parseReport('nothing')).toEqual({
      image: 'nothing',
      state: 'unknown'
    });
  });

  it('reads the running flag', () => {
    expect(parseRunning('true\n')).toBe(true);
    expect(parseRunning('false\n')).toBe(false);
    expect(parseRunning('')).toBe(false);
  });

  it('reads the head sha, or nothing', () => {
    expect(headShaOf('abc1234\n')).toBe('abc1234');
    expect(headShaOf('null\n')).toBeUndefined();
    expect(headShaOf('')).toBeUndefined();
  });
});

describe('waitPlan', () => {
  it('checks every ten seconds, once more than the intervals', () => {
    expect(waitPlan(30)).toEqual({ intervalMs: 10_000, checks: 181 });
    expect(waitPlan(1)).toEqual({ intervalMs: 10_000, checks: 7 });
  });

  it('checks once for no wait', () => {
    expect(waitPlan(0).checks).toBe(1);
    expect(waitPlan(-3).checks).toBe(1);
  });
});
