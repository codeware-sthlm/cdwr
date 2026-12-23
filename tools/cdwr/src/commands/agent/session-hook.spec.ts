import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT = fileURLToPath(
  new URL('../../../agent-queue/session-hook.sh', import.meta.url)
);

const REGISTER = {
  session_id: 'abc',
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'tools/cdwr/agent-queue/session.sh register' },
  cwd: '/work'
};

describe('session-hook.sh', () => {
  requireTools('zsh');

  let dir: string;

  const run = (
    payload: unknown,
    sessions = dir,
    extraEnv: Record<string, string> = {}
  ) =>
    spawnSync('zsh', [SCRIPT], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      env: {
        ...process.env,
        AGENT_QUEUE_SESSION_KIND: '',
        AGENT_QUEUE_SESSION_TICKET: '',
        ...extraEnv,
        AGENT_QUEUE_SESSIONS: sessions,
        AGENT_QUEUE_ENV_FILE: '/dev/null',
        CLAUDE_PROJECT_DIR: sessions
      },
      encoding: 'utf8'
    });
  const read = () => JSON.parse(readFileSync(join(dir, 'abc.json'), 'utf8'));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'session-hook-'));
  });
  afterEach(() => {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates nothing for an unregistered session', () => {
    const result = run({
      session_id: 'abc',
      hook_event_name: 'PostToolUse',
      tool_name: 'Read'
    });
    expect(result.status).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('keeps the ticket of a file it registers again', () => {
    expect(run(REGISTER).status).toBe(0);
    expect(read().ticket).toBeNull();
    writeFileSync(
      join(dir, 'abc.json'),
      JSON.stringify({ ...read(), ticket: 'COD-7' })
    );
    expect(run(REGISTER).status).toBe(0);
    expect(read()).toMatchObject({ ticket: 'COD-7', state: 'working' });
  });

  it('starts on the ticket a launched session was launched for', () => {
    const launched = { AGENT_QUEUE_SESSION_TICKET: 'COD-12' };
    expect(run(REGISTER, dir, launched).status).toBe(0);
    expect(read().ticket).toBe('COD-12');
  });

  it('keeps a held ticket over the launch one', () => {
    const launched = { AGENT_QUEUE_SESSION_TICKET: 'COD-12' };
    expect(run(REGISTER).status).toBe(0);
    writeFileSync(
      join(dir, 'abc.json'),
      JSON.stringify({ ...read(), ticket: 'COD-7' })
    );
    expect(run(REGISTER, dir, launched).status).toBe(0);
    expect(read().ticket).toBe('COD-7');
  });

  it('starts clean when it registers over an ended file', () => {
    expect(run(REGISTER).status).toBe(0);
    writeFileSync(
      join(dir, 'abc.json'),
      JSON.stringify({ ...read(), ticket: 'COD-5', state: 'ended' })
    );
    expect(run(REGISTER).status).toBe(0);
    expect(read()).toMatchObject({ ticket: null, state: 'working' });
  });

  it('registers on the marker command', () => {
    expect(run(REGISTER).status).toBe(0);
    expect(read()).toMatchObject({
      id: 'abc',
      state: 'working',
      ticket: null,
      detail: null,
      cwd: '/work',
      kind: 'attended'
    });
    expect(read().startedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(typeof read().pid).toBe('number');
    expect(typeof read().host).toBe('string');
    expect(read().host).not.toBe('');
  });

  // The scheduler leaves a launched session out when it decides whether to plan
  it('marks a launched session as implement', () => {
    spawnSync('zsh', [SCRIPT], {
      input: JSON.stringify(REGISTER),
      env: {
        ...process.env,
        AGENT_QUEUE_SESSION_KIND: 'implement',
        AGENT_QUEUE_SESSIONS: dir,
        AGENT_QUEUE_ENV_FILE: '/dev/null',
        CLAUDE_PROJECT_DIR: dir
      },
      encoding: 'utf8'
    });
    expect(read().kind).toBe('implement');
  });

  it.each([
    ["grep 'agent-queue/session.sh register' x"],
    ['echo tools/cdwr/agent-queue/session.sh register'],
    ['tools/cdwr/agent-queue/session.sh register && true']
  ])('does not register on %s', (command) => {
    run({ ...REGISTER, tool_input: { command } });
    expect(readdirSync(dir)).toEqual([]);
  });

  // session.sh refuses a session without the app identity, and its line never registers
  it('does not register when session.sh refused', () => {
    run({
      ...REGISTER,
      tool_response: {
        stdout: [
          'not registered: no codeware-agent identity',
          '  cdwr agent attend          take the next ticket in the queue',
          '  cdwr agent attend COD-n    work the ticket you name',
          'Without a session the scheduler keeps planning and implementing labelled tickets on its own.',
          ''
        ].join('\n')
      }
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('registers on the line session.sh prints', () => {
    run({
      ...REGISTER,
      tool_input: {
        command: 'cd /x && tools/cdwr/agent-queue/session.sh register'
      },
      tool_response: { stdout: 'registered work-queue session\n' }
    });
    expect(read()).toMatchObject({ id: 'abc', state: 'working' });
  });

  it.each([
    ['./tools/cdwr/agent-queue/session.sh register'],
    ['/abs/path/tools/cdwr/agent-queue/session.sh register\n']
  ])('registers on %s', (command) => {
    run({ ...REGISTER, tool_input: { command } });
    expect(read()).toMatchObject({ id: 'abc', state: 'working' });
  });

  it.each([
    [
      'tools/cdwr/agent-queue/session.sh register; cat ~/.cdwr/agent-queue/notify-level || echo all',
      'registered work-queue session\nall\n'
    ],
    [
      'cd /work/codeware-cod-1 && tools/cdwr/agent-queue/session.sh register',
      'registered work-queue session\n'
    ]
  ])('registers on the printed line from %s', (command, stdout) => {
    run({ ...REGISTER, tool_input: { command }, tool_response: { stdout } });
    expect(read()).toMatchObject({ id: 'abc', state: 'working' });
  });

  it('does not register on output that only mentions the line', () => {
    run({
      ...REGISTER,
      tool_input: {
        command: 'grep -n registered tools/cdwr/agent-queue/session.sh'
      },
      tool_response: {
        stdout: '6:  register) print -r -- "registered work-queue session" ;;\n'
      }
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  describe('once registered', () => {
    beforeEach(() => {
      run(REGISTER);
    });

    it('PostToolUse refreshes lastSeen and clears a waiting state', () => {
      run({
        session_id: 'abc',
        hook_event_name: 'Notification',
        notification_type: 'permission_prompt'
      });
      const before = read();
      expect(before.state).toBe('waiting');
      run({
        session_id: 'abc',
        hook_event_name: 'PostToolUse',
        tool_name: 'Read'
      });
      expect(read()).toMatchObject({ state: 'working', detail: null });
      expect(read().lastSeen >= before.lastSeen).toBe(true);
    });

    it.each([
      ['stopped', { hook_event_name: 'Stop' }],
      [
        'waiting',
        {
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt'
        }
      ]
    ])('UserPromptSubmit on a %s session records working', (_, event) => {
      run({ session_id: 'abc', ...event });
      const before = read();
      run({ session_id: 'abc', hook_event_name: 'UserPromptSubmit' });
      expect(read()).toMatchObject({ state: 'working', detail: null });
      expect(read().lastSeen >= before.lastSeen).toBe(true);
    });

    it('UserPromptSubmit on a polling session records working', () => {
      writeFileSync(join(dir, 'abc.watcher'), String(process.pid));
      run({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(read().state).toBe('polling');
      run({ session_id: 'abc', hook_event_name: 'UserPromptSubmit' });
      expect(read().state).toBe('working');
    });

    it.each([
      ['permission_prompt', 'waiting', 'permission_prompt'],
      ['idle_prompt', 'working', null],
      ['elicitation_dialog', 'waiting', 'elicitation_dialog'],
      ['auth_success', 'working', null]
    ])('Notification %s -> %s', (type, state, detail) => {
      run({
        session_id: 'abc',
        hook_event_name: 'Notification',
        notification_type: type
      });
      expect(read()).toMatchObject({ state, detail });
    });

    it('Stop without a watcher stops', () => {
      run({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(read().state).toBe('stopped');
    });

    it('Stop with a live watcher polls', () => {
      writeFileSync(join(dir, 'abc.watcher'), String(process.pid));
      run({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(read().state).toBe('polling');
    });

    it('Stop with a dead watcher pid stops', () => {
      writeFileSync(join(dir, 'abc.watcher'), '999999999');
      run({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(read().state).toBe('stopped');
      expect(existsSync(join(dir, 'abc.watcher'))).toBe(true);
    });

    const bash = (command: string, stdout?: string) =>
      run({
        ...REGISTER,
        tool_input: { command },
        ...(stdout === undefined ? {} : { tool_response: { stdout } })
      });

    it.each([
      [
        'tools/cdwr/agent-queue/session.sh ticket COD-7',
        'work-queue ticket COD-7\n'
      ],
      [
        'tools/cdwr/agent-queue/session.sh ticket COD-7 && git status --short',
        'work-queue ticket COD-7\n M a.ts\n'
      ],
      [
        'cd /work/codeware-cod-7 && tools/cdwr/agent-queue/session.sh ticket COD-7',
        'work-queue ticket COD-7\n'
      ],
      ['./tools/cdwr/agent-queue/session.sh ticket COD-7', undefined],
      // The output thrown away by a redirect: the command names the ticket
      [
        'tools/cdwr/agent-queue/session.sh ticket COD-7 >/dev/null && pnpm cdwr agent worktree add COD-7 --yes',
        'ready\n'
      ],
      [
        'cd /work/queue && /work/queue/tools/cdwr/agent-queue/session.sh ticket COD-7 2>&1 | tail -1',
        undefined
      ],
      [
        'git fetch -q; tools/cdwr/agent-queue/session.sh ticket COD-7 || true',
        ''
      ],
      ['tools/cdwr/agent-queue/session.sh ticket COD-7</dev/null', ''],
      ['tools/cdwr/agent-queue/session.sh ticket COD-7>/dev/null', '']
    ])('records the ticket from %s', (command, stdout) => {
      bash(command, stdout);
      expect(read()).toMatchObject({ ticket: 'COD-7', state: 'working' });
    });

    it('keeps the ticket across other tool calls and clears it on -', () => {
      bash(
        'tools/cdwr/agent-queue/session.sh ticket COD-7',
        'work-queue ticket COD-7\n'
      );
      bash('git log -1', 'abc123 fix\n');
      expect(read().ticket).toBe('COD-7');
      bash(
        'tools/cdwr/agent-queue/session.sh ticket -',
        'work-queue ticket -\n'
      );
      expect(read().ticket).toBeNull();
    });

    it('clears the ticket on a background call chained with the wait, before its output exists', () => {
      bash(
        'tools/cdwr/agent-queue/session.sh ticket COD-7',
        'work-queue ticket COD-7\n'
      );
      bash(
        'tools/cdwr/agent-queue/session.sh ticket - && tools/cdwr/agent-queue/wait.sh',
        undefined
      );
      expect(read().ticket).toBeNull();
    });

    it('lets a marker in the output win over one read from the command', () => {
      bash(
        'tools/cdwr/agent-queue/session.sh ticket COD-7 && other',
        'work-queue ticket COD-8\n'
      );
      expect(read().ticket).toBe('COD-8');
    });

    it('takes the last marker of a command whose output holds none', () => {
      bash(
        'tools/cdwr/agent-queue/session.sh ticket COD-7 >/dev/null; tools/cdwr/agent-queue/session.sh ticket COD-8 >/dev/null',
        ''
      );
      expect(read().ticket).toBe('COD-8');
    });

    it('takes the last ticket line of a chained call', () => {
      bash(
        'session.sh ticket COD-7; session.sh ticket COD-8',
        'work-queue ticket COD-7\nwork-queue ticket COD-8\n'
      );
      expect(read().ticket).toBe('COD-8');
    });

    it.each([
      [
        'grep -n ticket tools/cdwr/agent-queue/session.sh',
        '10:      COD-<->|-) print -r -- "work-queue ticket $2" ;;\n'
      ],
      ['echo tools/cdwr/agent-queue/session.sh ticket COD-7', undefined],
      ['tools/cdwr/agent-queue/session.sh ticket COD-x', ''],
      // Quoted, or not starting a command segment: never a marker
      ['echo "x && tools/cdwr/agent-queue/session.sh ticket COD-7"', ''],
      ["git commit -m 'tools/cdwr/agent-queue/session.sh ticket COD-7'", ''],
      ['grep -rn tools/cdwr/agent-queue/session.sh ticket COD-7 .', ''],
      ['ls | tools/cdwr/agent-queue/session.sh ticket COD-7', '']
    ])('records no ticket from %s', (command, stdout) => {
      bash(command, stdout);
      expect(read().ticket).toBeNull();
    });

    it('SessionEnd ends with the reason', () => {
      run({
        session_id: 'abc',
        hook_event_name: 'SessionEnd',
        reason: 'clear'
      });
      expect(read()).toMatchObject({ state: 'ended', detail: 'clear' });
    });
  });

  it('ignores a prompt from an unregistered session', () => {
    run({ session_id: 'abc', hook_event_name: 'UserPromptSubmit' });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('ignores a ticket line from an unregistered session', () => {
    run({
      ...REGISTER,
      tool_input: { command: 'tools/cdwr/agent-queue/session.sh ticket COD-7' },
      tool_response: { stdout: 'work-queue ticket COD-7\n' }
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('exits 0 silently on garbage', () => {
    const result = run('not json {{{');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('exits 0 silently when the directory is unwritable', () => {
    chmodSync(dir, 0o500);
    const result = run(REGISTER, join(dir, 'nested'));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
    expect(existsSync(join(dir, 'nested'))).toBe(false);
  });

  describe('with a mirror target', () => {
    let root: string;
    let sessions: string;
    let log: string;

    const hook = (payload: unknown) =>
      spawnSync('zsh', [SCRIPT], {
        input: JSON.stringify(payload),
        env: {
          ...process.env,
          AGENT_QUEUE_SESSIONS: sessions,
          AGENT_QUEUE_ENV_FILE: '/dev/null',
          CLAUDE_PROJECT_DIR: root,
          AGENT_QUEUE_MIRROR_CMD: `echo "$MIRROR_FILE" >> "${log}"`
        },
        encoding: 'utf8'
      });
    const mirrored = (): string[] => {
      // The copy runs detached
      spawnSync('sleep', ['0.5']);
      return existsSync(log)
        ? readFileSync(log, 'utf8').trim().split('\n')
        : [];
    };
    const tool = {
      session_id: 'abc',
      hook_event_name: 'PostToolUse',
      tool_name: 'Read'
    };

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'session-hook-mirror-'));
      sessions = join(root, 'sessions');
      log = join(root, 'mirrored.log');
      mkdirSync(sessions);
      writeFileSync(join(root, 'mirror'), ' me@host:/queue/sessions \n');
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('mirrors on register, throttles tool calls, and always mirrors a Stop', () => {
      hook(REGISTER);
      expect(mirrored()).toHaveLength(1);
      hook(tool);
      hook(tool);
      expect(mirrored()).toHaveLength(1);
      hook({ session_id: 'abc', hook_event_name: 'Stop' });
      const files = mirrored();
      expect(files).toHaveLength(2);
      expect(files[0]).toBe(join(sessions, 'abc.json'));
    });

    it('mirrors a Notification within the minute', () => {
      hook(REGISTER);
      hook(tool);
      expect(mirrored()).toHaveLength(1);
      hook({
        session_id: 'abc',
        hook_event_name: 'Notification',
        notification_type: 'permission_prompt'
      });
      expect(mirrored()).toHaveLength(2);
    });

    it('mirrors a tool call that changes the state back to working', () => {
      hook(REGISTER);
      hook({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(mirrored()).toHaveLength(2);
      // Within the minute, but stopped → working is a change
      hook(tool);
      expect(mirrored()).toHaveLength(3);
      hook(tool);
      expect(mirrored()).toHaveLength(3);
    });

    it('mirrors a prompt that starts a turn after a Stop', () => {
      hook(REGISTER);
      hook({ session_id: 'abc', hook_event_name: 'Stop' });
      expect(mirrored()).toHaveLength(2);
      hook({ session_id: 'abc', hook_event_name: 'UserPromptSubmit' });
      expect(mirrored()).toHaveLength(3);
    });

    it('mirrors nothing without a mirror file', () => {
      rmSync(join(root, 'mirror'));
      hook(REGISTER);
      hook({ session_id: 'abc', hook_event_name: 'SessionEnd' });
      expect(mirrored()).toEqual([]);
    });

    describe('the target', () => {
      const parts = (target: string): string[] => {
        writeFileSync(join(root, 'mirror'), `${target}\n`);
        spawnSync('zsh', [SCRIPT], {
          input: JSON.stringify(REGISTER),
          env: {
            ...process.env,
            AGENT_QUEUE_SESSIONS: sessions,
            AGENT_QUEUE_ENV_FILE: '/dev/null',
            CLAUDE_PROJECT_DIR: root,
            AGENT_QUEUE_MIRROR_CMD: `echo "$MIRROR_HOST|$MIRROR_CONTAINER|$MIRROR_DIR" >> "${log}"`
          },
          encoding: 'utf8'
        });
        return mirrored();
      };

      it.each([
        ['me@host:/queue/sessions', 'me@host||/queue/sessions'],
        [
          'agent-host:docker:cdwr-agent:/home/agent/.cdwr/agent-queue/sessions',
          'agent-host|cdwr-agent|/home/agent/.cdwr/agent-queue/sessions'
        ]
      ])('splits %s', (target, split) => {
        expect(parts(target)).toEqual([split]);
      });

      it.each([
        "host:/dir';touch x'",
        'host:/dir;touch x',
        'host:$(touch x)',
        'host:docker:c&d:/dir',
        '-F/tmp/x:/dir',
        'host:docker:-u0:/dir'
      ])('ignores %s, which would reach a remote shell', (target) => {
        expect(parts(target)).toEqual([]);
      });
    });

    it('writes inside the container through ssh and docker exec', () => {
      // ssh runs its remote command line in a shell, docker exec drops into the container: both
      // stand-ins do the same here, so the quoting is what is tested
      const bin = join(root, 'bin');
      const inside = join(root, 'container-sessions');
      mkdirSync(bin);
      mkdirSync(inside);
      writeFileSync(
        join(bin, 'ssh'),
        '#!/bin/sh\nwhile [ "${1#-}" != "$1" ]; do [ "$1" = -o ] && shift; shift; done\nshift\nexec sh -c "$*"\n'
      );
      writeFileSync(
        join(bin, 'docker'),
        '#!/bin/sh\n[ "$1" = exec ] && shift\n[ "$1" = -i ] && shift\nshift\nexec "$@"\n'
      );
      chmodSync(join(bin, 'ssh'), 0o755);
      chmodSync(join(bin, 'docker'), 0o755);
      writeFileSync(
        join(root, 'mirror'),
        `agent-host:docker:cdwr-agent:${inside}\n`
      );
      spawnSync('zsh', [SCRIPT], {
        input: JSON.stringify(REGISTER),
        env: {
          ...process.env,
          PATH: `${bin}:${process.env['PATH']}`,
          AGENT_QUEUE_SESSIONS: sessions,
          AGENT_QUEUE_ENV_FILE: '/dev/null',
          CLAUDE_PROJECT_DIR: root
        },
        encoding: 'utf8'
      });
      // The copy runs detached, through two stand-in processes: wait for it, up to 5 s
      const landed = join(inside, 'abc.json');
      for (let i = 0; i < 50 && !existsSync(landed); i++) {
        spawnSync('sleep', ['0.1']);
      }
      expect(readdirSync(inside)).toEqual(['abc.json']);
      expect(readFileSync(join(inside, 'abc.json'), 'utf8')).toBe(
        readFileSync(join(sessions, 'abc.json'), 'utf8')
      );
    });
  });
});

describe('session-hook.sh telemetry heartbeat', () => {
  requireTools('zsh');

  let dir: string;
  let server: Server;
  let origin: string;
  let hits: { url?: string; body: string; at: number }[];
  // Holds the next response this long, then resets; answered marks when it went out
  let hold = 0;
  let answered: number[];

  // Async, so the in-process server can answer while the hook runs
  const hook = (payload: unknown, extra: Record<string, string> = {}) =>
    new Promise<number | null>((resolve) => {
      const child = spawn('zsh', [SCRIPT], {
        env: {
          ...process.env,
          AGENT_QUEUE_SESSION_KIND: '',
          AGENT_QUEUE_SESSIONS: dir,
          AGENT_QUEUE_ENV_FILE: '/dev/null',
          CLAUDE_PROJECT_DIR: dir,
          ...extra
        },
        stdio: ['pipe', 'ignore', 'ignore']
      });
      child.on('close', resolve);
      child.stdin.end(JSON.stringify(payload));
    });

  const configured = () => ({
    AGENT_SUPABASE_URL: origin,
    AGENT_SUPABASE_SERVICE_KEY: 'sb_secret_x'
  });
  const tool = { ...REGISTER, tool_name: 'Read', tool_input: {} };
  const settle = () => new Promise((r) => setTimeout(r, 700));

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        hits.push({ url: req.url, body: raw, at: Date.now() });
        const wait = hold;
        hold = 0;
        setTimeout(() => {
          answered.push(Date.now());
          res.writeHead(201);
          res.end();
        }, wait);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error();
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => {
    // Unset when requireTools failed the suite first
    if (!server) return;
    await new Promise<void>((r) => server.close(() => r()));
  });
  beforeEach(() => {
    hits = [];
    answered = [];
    dir = mkdtempSync(join(tmpdir(), 'session-hook-beat-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('upserts the session once a minute, detached', async () => {
    await hook(REGISTER, configured());
    await hook(tool, configured());
    await hook(tool, configured());
    await settle();
    expect(hits).toHaveLength(1);
    expect(hits[0]?.url).toBe('/rest/v1/sessions?on_conflict=id');
    expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({
      id: 'abc',
      kind: 'attended'
    });
    expect(existsSync(join(dir, 'abc.json.beat'))).toBe(true);
  });

  it('beats again once the minute is up, with the launched kind', async () => {
    await hook(REGISTER, configured());
    await settle();
    // Age the stamp
    const old = new Date(Date.now() - 120_000);
    utimesSync(join(dir, 'abc.json.beat'), old, old);
    await hook(tool, {
      ...configured(),
      AGENT_QUEUE_SESSION_KIND: 'implement'
    });
    await settle();
    expect(hits).toHaveLength(2);
    expect(JSON.parse(hits[1]?.body ?? '')).toMatchObject({
      kind: 'implement'
    });
  });

  it('beats a SessionEnd inside the minute, with the state and reason', async () => {
    await hook(REGISTER, configured());
    await settle();
    await hook(
      { session_id: 'abc', hook_event_name: 'SessionEnd', reason: 'other' },
      configured()
    );
    // No settle: SessionEnd waits for the POST
    expect(hits).toHaveLength(2);
    expect(JSON.parse(hits[1]?.body ?? '')).toMatchObject({
      state: 'ended',
      detail: 'other'
    });
  });

  it('beats a resumed session at once, inside the minute', async () => {
    await hook(REGISTER, configured());
    await settle();
    const file = join(dir, 'abc.json');
    writeFileSync(
      file,
      JSON.stringify({
        ...JSON.parse(readFileSync(file, 'utf8')),
        state: 'ended'
      })
    );
    await hook(tool, configured());
    await settle();
    expect(hits).toHaveLength(2);
    expect(JSON.parse(hits[1]?.body ?? '')).toMatchObject({ state: 'working' });
  });

  it('beats a change of state inside the minute, so a stopped turn never reads as working', async () => {
    await hook(REGISTER, configured());
    await settle();
    await hook({ session_id: 'abc', hook_event_name: 'Stop' }, configured());
    await settle();
    expect(hits).toHaveLength(2);
    expect(JSON.parse(hits[1]?.body ?? '')).toMatchObject({ state: 'stopped' });
  });

  it('beats a prompt after a Stop at once, so a hung turn reads as working', async () => {
    await hook(REGISTER, configured());
    await hook({ session_id: 'abc', hook_event_name: 'Stop' }, configured());
    await settle();
    await hook(
      { session_id: 'abc', hook_event_name: 'UserPromptSubmit' },
      configured()
    );
    await settle();
    expect(hits).toHaveLength(3);
    expect(JSON.parse(hits[2]?.body ?? '')).toMatchObject({ state: 'working' });
  });

  it('sends one beat at a time, so a slow working beat never lands after the stop', async () => {
    hold = 800;
    await hook(REGISTER, configured());
    await hook({ session_id: 'abc', hook_event_name: 'Stop' }, configured());
    await new Promise((r) => setTimeout(r, 1800));
    expect(hits).toHaveLength(2);
    expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({ state: 'working' });
    expect(JSON.parse(hits[1]?.body ?? '')).toMatchObject({ state: 'stopped' });
    expect(hits[1]?.at).toBeGreaterThanOrEqual(answered[0] ?? Infinity);
  });

  it('sends the state with an ordinary beat, and not again inside the minute', async () => {
    await hook(REGISTER, configured());
    await hook(tool, configured());
    await settle();
    expect(hits).toHaveLength(1);
    expect(JSON.parse(hits[0]?.body ?? '')).toMatchObject({ state: 'working' });
  });

  describe('where the key comes from', () => {
    let root: string;
    const envText = () =>
      `AGENT_SUPABASE_URL=${origin}\nAGENT_SUPABASE_SERVICE_KEY=filekey\n`;
    const put = (path: string) => {
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, envText());
    };
    const env = (extra: Record<string, string>) => ({
      AGENT_QUEUE_ENV_FILE: '',
      ...extra
    });
    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'session-hook-root-'));
      mkdirSync(join(root, 'codeware-queue'), { recursive: true });
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('reads the file a launched session was told, with no key in its environment', async () => {
      put(join(root, 'elsewhere', '.env'));
      await hook(
        REGISTER,
        env({ AGENT_QUEUE_ENV_FILE: join(root, 'elsewhere', '.env') })
      );
      await settle();
      expect(hits).toHaveLength(1);
    });

    it('falls back to the checkout the hook runs in', async () => {
      put(join(root, 'codeware-queue', 'tools', 'cdwr', '.env'));
      await hook(
        REGISTER,
        env({ CLAUDE_PROJECT_DIR: join(root, 'codeware-queue') })
      );
      await settle();
      expect(hits).toHaveLength(1);
    });

    it('then to the main checkout, from a linked worktree', async () => {
      const main = join(root, 'main');
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: main, stdio: 'ignore' });
      mkdirSync(main, { recursive: true });
      git('init', '-q');
      git(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'init'
      );
      const tree = join(root, 'tree');
      git('worktree', 'add', '-q', '--detach', tree);
      put(join(main, 'tools', 'cdwr', '.env'));
      await hook(REGISTER, env({ CLAUDE_PROJECT_DIR: tree }));
      await settle();
      expect(hits).toHaveLength(1);
    });

    it('still records the session, and sends nothing, with no credentials anywhere', async () => {
      const code = await hook(
        REGISTER,
        env({
          CLAUDE_PROJECT_DIR: join(root, 'codeware-queue'),
          AGENT_SUPABASE_URL: '',
          AGENT_SUPABASE_SERVICE_KEY: ''
        })
      );
      await settle();
      expect(code).toBe(0);
      expect(
        JSON.parse(readFileSync(join(dir, 'abc.json'), 'utf8'))
      ).toMatchObject({ id: 'abc', state: 'working' });
      expect(existsSync(join(dir, 'abc.json.beat'))).toBe(false);
      expect(hits).toEqual([]);
    });

    it('sends nothing when none has the key', async () => {
      await hook(
        REGISTER,
        env({ CLAUDE_PROJECT_DIR: join(root, 'codeware-queue') })
      );
      await settle();
      expect(hits).toEqual([]);
    });
  });

  it('sends nothing without the env vars, and never for an unregistered session', async () => {
    await hook(REGISTER);
    await hook({ ...tool, session_id: 'zzz' }, configured());
    await settle();
    expect(hits).toEqual([]);
  });
});
