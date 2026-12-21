import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { libWithTempLauncher } from '../../testing/lib-sh-copy';
import { requireTools } from '../../testing/require-tools';

const QUEUE_DIR = fileURLToPath(
  new URL('../../../agent-queue', import.meta.url)
);
const SCRIPT = readFileSync(join(QUEUE_DIR, 'chat.sh'), 'utf8');
const code = SCRIPT.split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

const THREAD = '3f2b9c1e-7a44-4d0e-9b61-0c5d8e2f1a77';

type Event = {
  id: number;
  thread: string;
  kind: string;
  body: Record<string, unknown>;
};

describe('chat.sh', () => {
  it('stops on the first error', () => {
    expect(SCRIPT).toMatch(/^set -euo pipefail$/m);
  });

  // Max subscription only
  it('never lets an API key or a cloud provider take over billing', () => {
    expect(SCRIPT).toMatch(/^unset ANTHROPIC_API_KEY .*$/m);
  });

  it('never skips permissions and allows no bare Bash', () => {
    expect(code).not.toContain('--dangerously-skip-permissions');
    expect(code).not.toContain('bypassPermissions');
    expect(code).not.toMatch(/"Bash"/);
    expect(code).not.toContain('Bash(*)');
  });

  it('holds the thread lock before it sources anything', () => {
    expect(code.indexOf('mkdir "$LOCK"')).toBeGreaterThan(-1);
    expect(code.indexOf('mkdir "$LOCK"')).toBeLessThan(
      code.indexOf('source "$QUEUE_DIR/github-app.sh"')
    );
  });

  describe('run', () => {
    requireTools('zsh', 'jq');

    let server: Server;
    let apiUrl: string;
    // The fake Supabase: threads, the chat_events table and what was posted to runs
    let threads: Record<string, string>;
    let events: Event[];
    let runPosts: Record<string, unknown>[];
    let requests: string[];

    let dir: string;
    let bin: string;
    let queueHome: string;
    let scripts: string;
    let calls: string;
    let argvFile: string;
    let streamFile: string;
    let tokenPerms: string;

    beforeAll(async () => {
      server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const url = new URL(req.url ?? '/', 'http://x');
          const table = url.pathname.replace('/rest/v1/', '');
          requests.push(`${req.method} ${table}`);
          const send = (status: number, json?: unknown) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(json === undefined ? '' : JSON.stringify(json));
          };
          if (req.method === 'POST') {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as
              Record<string, unknown> | Record<string, unknown>[];
            const list = Array.isArray(body) ? body : [body];
            if (table === 'chat_events') {
              for (const row of list) {
                events.push({
                  id: events.length + 1,
                  thread: row['thread'] as string,
                  kind: row['kind'] as string,
                  body: row['body'] as Record<string, unknown>
                });
              }
            } else if (table === 'runs') {
              runPosts.push(...list);
            }
            return send(201);
          }
          if (table === 'chat_threads') {
            const id = url.searchParams.get('id')?.replace('eq.', '') ?? '';
            const status = threads[id];
            return send(200, status === undefined ? [] : [{ status }]);
          }
          if (table === 'chat_events') {
            const param = (name: string) => url.searchParams.get(name);
            let found = events.filter(
              (e) => e.thread === param('thread')?.replace('eq.', '')
            );
            const kind = param('kind');
            if (kind) found = found.filter((e) => e.kind === kind.slice(3));
            const after = param('id');
            if (after)
              found = found.filter((e) => e.id > Number(after.slice(3)));
            found = [...found].sort((a, b) =>
              param('order') === 'id.desc' ? b.id - a.id : a.id - b.id
            );
            return send(200, found.slice(0, Number(param('limit') ?? 1000)));
          }
          return send(404, []);
        });
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      );
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('no port');
      }
      apiUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      // Unset when requireTools failed the suite first
      if (!server) return;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // Rows the way the desk wrote them: user messages and earlier turn ends
    const seed = (
      rows: { kind: string; body: Record<string, unknown> }[],
      status = 'open'
    ): void => {
      threads[THREAD] = status;
      for (const row of rows) {
        events.push({ id: events.length + 1, thread: THREAD, ...row });
      }
    };
    const user = (text: string) => ({ kind: 'user-text', body: { text } });
    const turnEnd = (body: Record<string, unknown>) => ({
      kind: 'turn-end',
      body
    });
    // What the run stored, without the rows the desk wrote
    const stored = (): Pick<Event, 'kind' | 'body'>[] =>
      events
        .filter((e) => e.kind !== 'user-text' && e.thread === THREAD)
        .map(({ kind, body }) => ({ kind, body }));

    const fakeClaude = (lines: unknown[], exit = 0): void => {
      writeFileSync(
        streamFile,
        lines.map((line) => `${JSON.stringify(line)}\n`).join('')
      );
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\nprintf '%s\\0' "$@" > "${argvFile}"\necho called >> "${calls}"\ncat "${streamFile}"\nexit ${exit}\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
    };
    const claudeRan = (): boolean => existsSync(calls);
    const argv = (): string[] =>
      readFileSync(argvFile, 'utf8').split('\0').slice(0, -1);
    const after = (flag: string): string | undefined =>
      argv()[argv().indexOf(flag) + 1];
    // The arguments after a flag, up to the next flag
    const listAfter = (flag: string): string[] => {
      const all = argv();
      const rest = all.slice(all.indexOf(flag) + 1);
      const end = rest.findIndex((arg) => arg.startsWith('--'));
      return end === -1 ? rest : rest.slice(0, end);
    };

    const jsonl = (file: string): Record<string, unknown>[] =>
      readFileSync(join(queueHome, file), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    const month = (): string =>
      spawnSync('date', ['+%Y-%m'], { encoding: 'utf8' }).stdout.trim();
    const schedulerLog = (): string =>
      readFileSync(join(queueHome, 'logs', 'scheduler.log'), 'utf8');

    const start = (
      thread: string = THREAD,
      extraEnv: Record<string, string> = {}
    ): Promise<{ status: number | null; stderr: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn('zsh', [join(scripts, 'chat.sh'), thread], {
          env: {
            // Prints nothing: Linear tools are there
            AGENT_QUEUE_LINEAR_TOOLS_CMD: 'true',
            AGENT_QUEUE_HOST: 'container',
            // The session's launcher is sudo into the second user; the specs have neither
            AGENT_QUEUE_SESSION_LAUNCH: 'claude',
            AGENT_SUPABASE_URL: apiUrl,
            AGENT_SUPABASE_SERVICE_KEY: 'sb_secret_abc',
            ...extraEnv,
            PATH: `${bin}:${process.env['PATH'] ?? ''}`,
            HOME: join(dir, 'home'),
            AGENT_QUEUE_HOME: queueHome,
            AGENT_QUEUE_REPO: join(dir, 'ws', 'codeware-agent')
          },
          stdio: ['ignore', 'ignore', 'pipe']
        });
        let stderr = '';
        child.stderr.on('data', (chunk: Buffer) => (stderr += String(chunk)));
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, stderr }));
      });

    beforeEach(() => {
      threads = {};
      events = [];
      runPosts = [];
      requests = [];
      dir = mkdtempSync(join(tmpdir(), 'chat-sh-'));
      bin = join(dir, 'bin');
      queueHome = join(dir, 'queue');
      scripts = join(dir, 'scripts');
      calls = join(dir, 'calls');
      argvFile = join(dir, 'argv');
      streamFile = join(dir, 'stream');
      tokenPerms = join(dir, 'token-perms');
      mkdirSync(bin);
      mkdirSync(scripts);
      mkdirSync(join(dir, 'home'));
      mkdirSync(join(dir, 'ws', 'codeware-agent', 'tools', 'cdwr'), {
        recursive: true
      });
      writeFileSync(
        join(dir, 'ws', 'codeware-agent', 'tools', 'cdwr', '.env'),
        ''
      );
      copyFileSync(join(QUEUE_DIR, 'chat.sh'), join(scripts, 'chat.sh'));
      copyFileSync(join(QUEUE_DIR, 'chat.jq'), join(scripts, 'chat.jq'));
      libWithTempLauncher(scripts);
      for (const file of ['telemetry.sh', 'linear-tools.txt']) {
        copyFileSync(join(QUEUE_DIR, file), join(scripts, file));
      }
      // github-app.sh beside the script, stubbed: the real one has its own spec
      writeFileSync(
        join(scripts, 'github-app.sh'),
        `app_env() { [[ -r "$1" ]]; }\napp_token() { print -r -- "$1" > "${tokenPerms}"; export GH_TOKEN=ghs_stub; }\n`
      );
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    describe('refuses to start', () => {
      it.each([
        ['not-a-uuid'],
        [''],
        [THREAD.toUpperCase()],
        [`${THREAD}0`],
        ['../../etc']
      ])('on the thread id %j: exit 2, nothing run', async (thread) => {
        fakeClaude([]);
        seed([user('hi')]);
        expect((await start(thread)).status).toBe(2);
        expect(claudeRan()).toBe(false);
        expect(requests).toEqual([]);
        expect(schedulerLog()).toContain('chat: fail: not a thread id');
        expect(existsSync(join(queueHome, 'chat'))).toBe(false);
      });

      it.each(['', 'launchd'])(
        'outside the container (host %j): exit 1, nothing run',
        async (host) => {
          fakeClaude([]);
          seed([user('hi')]);
          expect((await start(THREAD, { AGENT_QUEUE_HOST: host })).status).toBe(
            1
          );
          expect(claudeRan()).toBe(false);
          expect(requests).toEqual([]);
          expect(schedulerLog()).toContain(
            'the chat runs only in the container'
          );
          expect(existsSync(join(queueHome, 'chat'))).toBe(false);
        }
      );

      it('without the Supabase key, and frees the lock', async () => {
        fakeClaude([]);
        seed([user('hi')]);
        expect(
          (await start(THREAD, { AGENT_SUPABASE_SERVICE_KEY: '' })).status
        ).toBe(1);
        expect(claudeRan()).toBe(false);
        expect(schedulerLog()).toContain('no Supabase service key');
        expect(existsSync(join(queueHome, 'chat', `${THREAD}.lock`))).toBe(
          false
        );
      });
    });

    describe('one unanswered message', () => {
      const draft = {
        title: 'Show the chat cost',
        description: 'On the desk.',
        ready: false
      };
      const stream = (session: string = THREAD) => [
        { type: 'system', subtype: 'init', session_id: session },
        {
          type: 'assistant',
          message: {
            content: [
              {
                type: 'text',
                text: `Here is a draft.\n\n\`\`\`cdwr-ticket-draft\n${JSON.stringify(draft)}\n\`\`\``
              },
              {
                type: 'tool_use',
                id: 'tu1',
                name: 'Read',
                input: { file_path: '/work/README.md' }
              }
            ]
          }
        },
        {
          type: 'user',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 'tu1', content: 'file text' }
            ]
          }
        },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          total_cost_usd: 0.5,
          num_turns: 2,
          session_id: session
        }
      ];

      it('stores the turn as rows and ends it', async () => {
        fakeClaude(stream());
        seed([user('Draft a ticket for the chat cost')]);
        const result = await start();
        expect(result.status).toBe(0);
        expect(stored()).toEqual([
          { kind: 'agent-text', body: { text: 'Here is a draft.' } },
          { kind: 'ticket-draft', body: draft },
          {
            kind: 'tool-use',
            body: {
              id: 'tu1',
              name: 'Read',
              input: { file_path: '/work/README.md' }
            }
          },
          {
            kind: 'tool-result',
            body: { id: 'tu1', text: 'file text', error: false }
          },
          {
            kind: 'turn-end',
            body: { upto: 1, cost: 0.5, turns: 2, session: true }
          }
        ]);
        // Every row belongs to the thread
        expect(events.every((e) => e.thread === THREAD)).toBe(true);
      });

      it('hands claude the message as its prompt', async () => {
        fakeClaude(stream());
        seed([user('Draft a ticket for the chat cost')]);
        await start();
        expect(after('-p')).toBe('Draft a ticket for the chat cost');
      });

      it('joins several unanswered messages into one prompt and answers them together', async () => {
        fakeClaude(stream());
        seed([
          turnEnd({ upto: 0, cost: 0, turns: 1, session: false }),
          user('first'),
          user('second')
        ]);
        await start();
        expect(after('-p')).toBe('first\n\nsecond');
        expect(stored().at(-1)).toEqual({
          kind: 'turn-end',
          body: { upto: 3, cost: 0.5, turns: 2, session: true }
        });
        // The one run answered both: no second call
        expect(readFileSync(calls, 'utf8')).toBe('called\n');
      });

      it('creates the session on a thread with no turn end', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        expect(after('--session-id')).toBe(THREAD);
        expect(argv()).not.toContain('--resume');
      });

      it('resumes the session once a turn end says there is one', async () => {
        fakeClaude(stream());
        seed([
          user('earlier'),
          turnEnd({ upto: 1, cost: 0.1, turns: 1, session: true }),
          user('and now')
        ]);
        await start();
        expect(after('--resume')).toBe(THREAD);
        expect(argv()).not.toContain('--session-id');
        expect(after('-p')).toBe('and now');
        expect(stored().at(-1)?.body).toMatchObject({
          upto: 3,
          session: true
        });
      });

      it('creates the session again when the last turn left none', async () => {
        fakeClaude(stream());
        seed([
          user('earlier'),
          turnEnd({ upto: 1, cost: 3, turns: 0, session: false, error: 'x' }),
          user('retry')
        ]);
        await start();
        expect(after('--session-id')).toBe(THREAD);
      });

      it('keeps session false when the result names another session', async () => {
        fakeClaude(stream('99999999-9999-4999-8999-999999999999'));
        seed([user('hi')]);
        await start();
        expect(stored().at(-1)?.body).toMatchObject({ session: false });
      });

      it('runs read-only: tools, permission mode and output format', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        expect(after('--tools')).toBe('Read,Grep,Glob,Bash');
        expect(after('--permission-mode')).toBe('dontAsk');
        expect(after('--permission-prompts')).toBe('none');
        expect(after('--output-format')).toBe('stream-json');
        expect(after('--max-budget-usd')).toBe('3');
        expect(argv()).toContain('--verbose');
      });

      it('allows no write: no Edit or Write, no bare Bash, no Linear write tool', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        const allowed = listAfter('--allowedTools');
        expect(allowed).toEqual(
          expect.arrayContaining(['Read', 'Grep', 'Glob'])
        );
        expect(
          allowed.filter((rule) => /^(Edit|Write|NotebookEdit)/.test(rule))
        ).toEqual([]);
        expect(allowed).not.toContain('Bash');
        expect(allowed.filter((rule) => rule.startsWith('Bash('))).toEqual([
          'Bash(pnpm cdwr agent status)',
          'Bash(pnpm cdwr agent status *)',
          'Bash(pnpm cdwr agent logs)',
          'Bash(pnpm cdwr agent logs *)',
          'Bash(gh api repos/codeware-sthlm/cdwr/*)'
        ]);
        // The Linear reads, and only those
        expect(allowed.filter((rule) => rule.startsWith('mcp__'))).toEqual([
          'mcp__agent_linear__list_issues',
          'mcp__agent_linear__get_issue',
          'mcp__agent_linear__list_comments',
          'mcp__agent_linear__list_issue_labels',
          'mcp__agent_linear__get_attachment'
        ]);
        expect(allowed.join(' ')).not.toMatch(/__(save|create|delete|update)_/);
        const denied = listAfter('--disallowedTools');
        expect(denied).toContain('Bash(gh api graphql*)');
        expect(denied).toContain('Read(//**/tools/cdwr/.env)');
      });

      it('asks for a read-only GitHub token', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        const perms = readFileSync(tokenPerms, 'utf8');
        expect(perms).toContain('"contents":"read"');
        expect(perms).not.toContain('write');
      });

      it('settles the reservation to the cost, in the ledger of the month', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        expect(jsonl('chat-spend.jsonl')).toEqual([
          { month: month(), thread: THREAD, cost: 3, kind: 'reserve' },
          { month: month(), thread: THREAD, cost: -2.5, kind: 'settle' }
        ]);
      });

      it('records an answered run, and frees the lock', async () => {
        fakeClaude(stream());
        seed([user('hi')]);
        await start();
        const rows = jsonl('runs.jsonl');
        expect(rows).toEqual([
          expect.objectContaining({ outcome: 'answered', ticket: '' })
        ]);
        expect(rows[0]?.['detail']).toContain(
          'chat 3f2b9c1e · $0.50 in 2 turns'
        );
        expect(runPosts).toEqual([
          expect.objectContaining({
            outcome: 'answered',
            job: expect.objectContaining({ kind: 'chat' }) as unknown
          })
        ]);
        expect(existsSync(join(queueHome, 'chat', `${THREAD}.lock`))).toBe(
          false
        );
        expect(schedulerLog()).toContain('chat: answered: 3f2b9c1e');
      });

      it('keeps the Supabase key out of claude and the argument list', async () => {
        const envLog = join(dir, 'claude-env');
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\nenv > "${envLog}"\nprintf '%s\\0' "$@" > "${argvFile}"\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
        seed([user('hi')]);
        await start();
        expect(readFileSync(envLog, 'utf8')).not.toContain('sb_secret_abc');
        expect(readFileSync(argvFile, 'utf8')).not.toContain('sb_secret_abc');
        expect(readFileSync(envLog, 'utf8')).toContain(
          'AGENT_QUEUE_SESSION_KIND=chat'
        );
      });
    });

    describe('nothing to answer', () => {
      it.each([
        ['the newest turn end covers the newest message', 2, 2],
        ['the newest turn end is past it', 2, 5]
      ])('%s', async (_name, _count, upto) => {
        fakeClaude([]);
        seed([user('a'), user('b'), turnEnd({ upto })]);
        const result = await start();
        expect(result.status).toBe(0);
        expect(claudeRan()).toBe(false);
        expect(stored()).toEqual([{ kind: 'turn-end', body: { upto } }]);
        expect(existsSync(join(queueHome, 'chat-spend.jsonl'))).toBe(false);
        expect(existsSync(join(queueHome, 'runs.jsonl'))).toBe(false);
      });

      it('on a thread with no message at all', async () => {
        fakeClaude([]);
        seed([]);
        expect((await start()).status).toBe(0);
        expect(claudeRan()).toBe(false);
        expect(events).toEqual([]);
      });
    });

    it('does not answer a closed thread', async () => {
      fakeClaude([]);
      seed([user('still there?')], 'closed');
      const result = await start();
      expect(result.status).toBe(0);
      expect(claudeRan()).toBe(false);
      expect(stored()).toEqual([]);
      expect(existsSync(join(queueHome, 'chat-spend.jsonl'))).toBe(false);
    });

    it('does not answer a thread that does not exist', async () => {
      fakeClaude([]);
      expect((await start()).status).toBe(0);
      expect(claudeRan()).toBe(false);
      expect(events).toEqual([]);
    });

    describe('the monthly cap', () => {
      const seedLedger = (cost: number): void => {
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          join(queueHome, 'chat-spend.jsonl'),
          JSON.stringify({
            month: month(),
            thread: 'other',
            cost,
            kind: 'settle'
          }) + '\n'
        );
      };

      it('says so and ends the turn, without a run', async () => {
        fakeClaude([]);
        seedLedger(0.5);
        writeFileSync(join(queueHome, 'chat-cap'), '1\n');
        seed([user('hi')]);
        const result = await start();
        expect(result.status).toBe(0);
        expect(claudeRan()).toBe(false);
        const rows = stored();
        expect(rows).toHaveLength(2);
        expect(rows[0]?.kind).toBe('agent-text');
        expect(rows[0]?.body['text']).toEqual(
          expect.stringContaining('monthly cap of $1 is reached')
        );
        expect(rows[1]).toEqual({
          kind: 'turn-end',
          body: { upto: 1, error: 'cap' }
        });
        // Nothing reserved on top of what was there
        expect(jsonl('chat-spend.jsonl')).toHaveLength(1);
        expect(jsonl('runs.jsonl')).toEqual([
          expect.objectContaining({ outcome: 'cap' })
        ]);
      });

      it('lets a turn run that fits under the cap', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.2, num_turns: 1 }]);
        seedLedger(0.5);
        writeFileSync(join(queueHome, 'chat-cap'), '3.5');
        seed([user('hi')]);
        await start();
        expect(claudeRan()).toBe(true);
      });

      it('takes 30 when the cap file is missing or not a number', async () => {
        fakeClaude([]);
        seedLedger(28);
        writeFileSync(join(queueHome, 'chat-cap'), 'lots');
        seed([user('hi')]);
        await start();
        expect(claudeRan()).toBe(false);
        expect(stored()[0]?.body['text']).toEqual(
          expect.stringContaining('monthly cap of $30 is reached')
        );
      });

      it('counts this month only', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.2, num_turns: 1 }]);
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          join(queueHome, 'chat-spend.jsonl'),
          JSON.stringify({
            month: '2020-01',
            thread: 'other',
            cost: 500,
            kind: 'settle'
          }) + '\n'
        );
        seed([user('hi')]);
        await start();
        expect(claudeRan()).toBe(true);
      });
    });

    describe('claude exits non-zero', () => {
      it('ends the turn with an error, charges the whole budget and records failed', async () => {
        fakeClaude([], 1);
        seed([user('hi')]);
        const result = await start();
        expect(result.status).toBe(0);
        expect(stored()).toEqual([
          {
            kind: 'turn-end',
            body: {
              upto: 1,
              cost: 3,
              turns: 0,
              session: false,
              error: 'claude exited 1'
            }
          }
        ]);
        // No result to settle by: the reservation stands
        expect(jsonl('chat-spend.jsonl')).toEqual([
          { month: month(), thread: THREAD, cost: 3, kind: 'reserve' }
        ]);
        expect(jsonl('runs.jsonl')).toEqual([
          expect.objectContaining({ outcome: 'failed' })
        ]);
        expect(runPosts).toEqual([
          expect.objectContaining({ outcome: 'failed' })
        ]);
        expect(existsSync(join(queueHome, 'chat', `${THREAD}.lock`))).toBe(
          false
        );
      });

      it('keeps the rows it streamed before it died', async () => {
        fakeClaude(
          [
            {
              type: 'assistant',
              message: { content: [{ type: 'text', text: 'Looking.' }] }
            },
            {
              type: 'result',
              is_error: true,
              total_cost_usd: 0.4,
              num_turns: 1
            }
          ],
          1
        );
        seed([user('hi')]);
        await start();
        expect(stored().map((r) => r.kind)).toEqual(['agent-text', 'turn-end']);
        expect(stored().at(-1)?.body).toMatchObject({
          cost: 0.4,
          error: 'claude exited 1'
        });
      });

      it('names the budget when the turn hit it', async () => {
        fakeClaude(
          [
            {
              type: 'result',
              subtype: 'error_max_budget_usd',
              is_error: true,
              total_cost_usd: 3.1,
              num_turns: 9
            }
          ],
          1
        );
        seed([user('hi')]);
        await start();
        expect(stored().at(-1)?.body).toMatchObject({
          error: 'stopped at the $3 turn budget'
        });
      });

      it('answers a message posted during the turn with a turn of its own', async () => {
        // The second message arrives while the first turn runs
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\necho called >> "${calls}"\nif [ "$(wc -l < "${calls}")" -eq 1 ]; then curl -sS -f -X POST -H 'Content-Type: application/json' -d '[{"thread":"${THREAD}","kind":"user-text","body":{"text":"one more"}}]' "${apiUrl}/rest/v1/chat_events" > /dev/null; fi\nprintf '%s\\n' '{"type":"result","total_cost_usd":0.1,"num_turns":1,"session_id":"${THREAD}"}'\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
        seed([user('first')]);
        await start();
        expect(readFileSync(calls, 'utf8')).toBe('called\ncalled\n');
        expect(stored().filter((r) => r.kind === 'turn-end')).toEqual([
          {
            kind: 'turn-end',
            body: { upto: 1, cost: 0.1, turns: 1, session: true }
          },
          {
            kind: 'turn-end',
            body: { upto: 2, cost: 0.1, turns: 1, session: true }
          }
        ]);
      });
    });

    describe('the thread lock', () => {
      const lockDir = (): string => join(queueHome, 'chat', `${THREAD}.lock`);

      it('exits quietly without running when a live process holds it', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.1, num_turns: 1 }]);
        seed([user('hi')]);
        mkdirSync(lockDir(), { recursive: true });
        // This process is running
        writeFileSync(join(lockDir(), 'pid'), `${process.pid}\n`);
        const result = await start();
        expect(result.status).toBe(0);
        expect(claudeRan()).toBe(false);
        expect(requests).toEqual([]);
        expect(existsSync(join(queueHome, 'chat-spend.jsonl'))).toBe(false);
        // Not ours to remove
        expect(readFileSync(join(lockDir(), 'pid'), 'utf8').trim()).toBe(
          String(process.pid)
        );
      });

      it('takes over a lock whose owner is gone', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.1, num_turns: 1 }]);
        seed([user('hi')]);
        const dead = spawnSync('sh', ['-c', 'echo $$'], {
          encoding: 'utf8'
        }).stdout.trim();
        mkdirSync(lockDir(), { recursive: true });
        writeFileSync(join(lockDir(), 'pid'), `${dead}\n`);
        const result = await start();
        expect(result.status).toBe(0);
        expect(claudeRan()).toBe(true);
        expect(stored().at(-1)?.kind).toBe('turn-end');
        expect(existsSync(lockDir())).toBe(false);
      });

      it('takes over a lock with no readable pid', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.1, num_turns: 1 }]);
        seed([user('hi')]);
        mkdirSync(lockDir(), { recursive: true });
        await start();
        expect(claudeRan()).toBe(true);
        expect(existsSync(lockDir())).toBe(false);
      });

      it('holds the lock while claude runs, as its own pid', async () => {
        const seen = join(dir, 'lock-pid');
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\ncat "${queueHome}/chat/${THREAD}.lock/pid" > "${seen}"\nprintf '%s\\n' '{"type":"result"}'\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
        seed([user('hi')]);
        await start();
        expect(readFileSync(seen, 'utf8').trim()).toMatch(/^\d+$/);
        expect(existsSync(lockDir())).toBe(false);
      });

      it('keeps another thread out of the way', async () => {
        fakeClaude([{ type: 'result', total_cost_usd: 0.1, num_turns: 1 }]);
        seed([user('hi')]);
        const other = '00000000-0000-4000-8000-000000000000';
        mkdirSync(join(queueHome, 'chat', `${other}.lock`), {
          recursive: true
        });
        writeFileSync(
          join(queueHome, 'chat', `${other}.lock`, 'pid'),
          `${process.pid}\n`
        );
        await start();
        expect(claudeRan()).toBe(true);
      });
    });
  });
});
