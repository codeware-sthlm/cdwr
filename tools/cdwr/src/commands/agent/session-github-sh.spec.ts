import { execFile, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT_PATH = fileURLToPath(
  new URL('../../../agent-queue/session-github.sh', import.meta.url)
);

const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

const APP_ID = '5282871';
const INSTALLATION_ID = '170690985';
const BOT_ID = 341333370;
const SESSION = 'abc-123';
const PAYLOAD = JSON.stringify({ session_id: SESSION });
// The shape GitHub issues now: three dot-separated base64url segments, 390 characters or so
const TOKEN = `ghs_5${'A1_'.repeat(14)}.${'b2-'.repeat(80)}.${'C3_'.repeat(30)}`;
const OLD_TOKEN = 'ghs_oldtoken';

const inMinutes = (minutes: number): string =>
  new Date(Date.now() + minutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');

type Result = { status: number; stdout: string; stderr: string };

const spawn = (
  args: string[],
  env: Record<string, string>,
  input = ''
): Promise<Result> =>
  new Promise((resolve) => {
    const child = execFile(
      'zsh',
      args,
      { env, encoding: 'utf8' },
      (error, stdout, stderr) =>
        resolve({
          status: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
    );
    child.stdin?.end(input);
  });

describe('session-github.sh', () => {
  describe.skipIf(!hasOpenssl)('run', () => {
    requireTools('zsh');

    let root: string;
    let key: string;
    let server: Server;
    let api: string;
    let requests: { method: string; url: string; auth: string }[];
    let exchange: 'ok' | 'denied';
    let expiresAt: string;

    // Per test
    let dir: string;
    let home: string;
    let project: string;
    let claudeEnv: string;
    let cache: string;

    const mints = (): number =>
      requests.filter((r) => r.url.endsWith('/access_tokens')).length;

    const baseEnv = (): Record<string, string> => ({
      PATH: process.env['PATH'] ?? '',
      HOME: dir,
      AGENT_QUEUE_HOME: home,
      AGENT_QUEUE_GITHUB_API: api,
      CLAUDE_PROJECT_DIR: project,
      CLAUDE_ENV_FILE: claudeEnv,
      AGENT_QUEUE_ATTENDED: '1'
    });

    const run = (
      mode: string,
      env: Record<string, string | undefined> = {},
      input = PAYLOAD
    ): Promise<Result> => {
      const merged = { ...baseEnv(), ...env };
      for (const name of Object.keys(merged)) {
        if (merged[name] === undefined) delete merged[name];
      }
      return spawn([SCRIPT_PATH, ...mode.split(' ')], merged as never, input);
    };

    // A fresh shell, as Claude Code starts before each Bash command
    const source = (extra = ''): Promise<Result> =>
      spawn(
        [
          '-c',
          [
            `source "${claudeEnv}"`,
            'print -r -- "token=$GH_TOKEN"',
            'print -r -- "github=$GITHUB_TOKEN"',
            'print -r -- "author=${GIT_AUTHOR_NAME:-unset}"',
            'print -r -- "ssh=$GIT_SSH_COMMAND"',
            `printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill`,
            extra
          ].join('\n')
        ],
        baseEnv()
      );

    const writeCache = (token: string, expires: string): void => {
      mkdirSync(join(home, 'github'), { recursive: true });
      writeFileSync(cache, JSON.stringify({ token, expires_at: expires }));
    };

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'session-github-sh-'));
      key = join(root, 'app.pem');
      spawnSync('openssl', [
        'genpkey',
        '-algorithm',
        'RSA',
        '-pkeyopt',
        'rsa_keygen_bits:2048',
        '-out',
        key
      ]);
      chmodSync(key, 0o600);

      server = createServer((req, res) => {
        req.on('data', () => undefined);
        req.on('end', () => {
          requests.push({
            method: req.method ?? '',
            url: req.url ?? '',
            auth: req.headers.authorization ?? ''
          });
          const send = (status: number, json: unknown) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(json));
          };
          if (
            req.method === 'POST' &&
            req.url === `/app/installations/${INSTALLATION_ID}/access_tokens`
          ) {
            if (exchange === 'denied') {
              send(401, { message: 'A JSON web token could not be decoded' });
            } else {
              send(201, { token: TOKEN, expires_at: expiresAt });
            }
          } else if (req.url === '/app') {
            send(200, { slug: 'codeware-agent' });
          } else if (req.url === '/users/codeware-agent%5Bbot%5D') {
            send(200, { id: BOT_ID, login: 'codeware-agent[bot]' });
          } else {
            send(404, { message: 'Not Found' });
          }
        });
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      );
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('no port');
      }
      api = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      // Unset when requireTools failed the suite first
      if (!server) return;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    });

    beforeEach(() => {
      requests = [];
      exchange = 'ok';
      expiresAt = inMinutes(60);
      dir = mkdtempSync(join(root, 'test-'));
      home = join(dir, 'queue');
      project = join(dir, 'project');
      claudeEnv = join(dir, 'claude-env');
      cache = join(home, 'github', `${SESSION}.json`);
      mkdirSync(join(project, 'tools', 'cdwr'), { recursive: true });
      writeFileSync(
        join(project, 'tools', 'cdwr', '.env'),
        [
          `AGENT_GITHUB_APP_ID=${APP_ID}`,
          `AGENT_GITHUB_APP_INSTALLATION_ID=${INSTALLATION_ID}`,
          `AGENT_GITHUB_APP_KEY_PATH=${key}`
        ].join('\n')
      );
      writeFileSync(claudeEnv, '');
    });

    it('start gives the session the bot identity and caches the token', async () => {
      const result = await run('start');
      expect(result.status).toBe(0);
      const out = JSON.parse(result.stdout) as { systemMessage: string };
      expect(out.systemMessage).toContain('codeware-agent[bot]');

      expect(statSync(cache).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(cache, 'utf8'))).toEqual({
        token: TOKEN,
        expires_at: expiresAt
      });

      const before = mints();
      const sourced = await source();
      expect(sourced.status).toBe(0);
      expect(sourced.stdout.trim().split('\n')).toEqual([
        `token=${TOKEN}`,
        `github=${TOKEN}`,
        'author=codeware-agent[bot]',
        'ssh=false',
        'protocol=https',
        'host=github.com',
        'username=x-access-token',
        `password=${TOKEN}`
      ]);
      // The cached token is far from expiry, so sourcing mints nothing
      expect(mints()).toBe(before);
    });

    it('token mints and rewrites the cache when under 10 minutes remain', async () => {
      writeCache(OLD_TOKEN, inMinutes(5));
      const envf = join(project, 'tools', 'cdwr', '.env');
      const result = await run(`token ${cache} ${envf}`);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(TOKEN);
      expect(mints()).toBe(1);
      expect(JSON.parse(readFileSync(cache, 'utf8'))).toEqual({
        token: TOKEN,
        expires_at: expiresAt
      });
      expect(statSync(cache).mode & 0o777).toBe(0o600);
    });

    it('token answers from the cache without a request while 30 minutes remain', async () => {
      const cached = `ghs_cached${'x'.repeat(30)}`;
      writeCache(cached, inMinutes(30));
      const envf = join(project, 'tools', 'cdwr', '.env');
      const result = await run(`token ${cache} ${envf}`);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(cached);
      expect(requests).toHaveLength(0);
    });

    it('token prints nothing and fails when the exchange is refused, and the next command gets no usable token', async () => {
      expect((await run('start')).status).toBe(0);
      writeCache(OLD_TOKEN, inMinutes(5));
      exchange = 'denied';
      requests = [];

      const envf = join(project, 'tools', 'cdwr', '.env');
      const result = await run(`token ${cache} ${envf}`);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe('');

      const sourced = await source();
      expect(sourced.stdout).toContain('token=no-app-token\n');
      expect(sourced.stdout).toContain('github=no-app-token\n');
    });

    it('start fails closed when the exchange is refused', async () => {
      exchange = 'denied';
      const result = await run('start');
      expect(result.status).toBe(0);
      const out = JSON.parse(result.stdout) as {
        systemMessage: string;
        hookSpecificOutput: { additionalContext: string };
      };
      expect(out.systemMessage).toContain('no app token');
      expect(out.systemMessage).toContain(
        'A JSON web token could not be decoded'
      );
      expect(out.hookSpecificOutput.additionalContext).toContain(
        'no app token'
      );
      expect(existsSync(cache)).toBe(false);

      const sourced = await source();
      expect(sourced.stdout.trim().split('\n')).toEqual([
        'token=no-app-token',
        'github=no-app-token',
        'author=unset',
        'ssh=false',
        'protocol=https',
        'host=github.com',
        'username=x-access-token',
        'password=no-app-token'
      ]);
    });

    it('start writes the closed env before the bot lines, so a killed hook leaves it closed', async () => {
      expect((await run('start')).status).toBe(0);
      const lines = readFileSync(claudeEnv, 'utf8').split('\n');
      const closed = lines.indexOf(
        'export GH_TOKEN=no-app-token GITHUB_TOKEN=no-app-token'
      );
      const refresh = lines.findIndex((l) => l.startsWith('GH_TOKEN="$(zsh'));
      expect(closed).toBeGreaterThanOrEqual(0);
      expect(closed).toBeLessThan(refresh);
      expect(lines.indexOf("export GIT_SSH_COMMAND='false'")).toBeLessThan(
        closed
      );
    });

    it('a refused start after a working one fails closed and drops the bot author', async () => {
      expect((await run('start')).status).toBe(0);
      exchange = 'denied';
      expect((await run('start')).status).toBe(0);

      const sourced = await source();
      expect(sourced.stdout).toContain('token=no-app-token\n');
      expect(sourced.stdout).toContain('author=unset\n');
      expect(sourced.stdout).toContain('password=no-app-token\n');
    });

    it('start fails closed when the .env is missing', async () => {
      rmSync(join(project, 'tools', 'cdwr', '.env'));
      const result = await run('start');
      expect(result.status).toBe(0);
      const out = JSON.parse(result.stdout) as {
        systemMessage: string;
        hookSpecificOutput: { additionalContext: string };
      };
      expect(out.systemMessage).toContain('no app token');
      expect(out.systemMessage).toContain('not readable');
      expect(out.hookSpecificOutput.additionalContext).toBeTruthy();
      expect(requests).toHaveLength(0);

      const sourced = await source();
      expect(sourced.stdout).toContain('token=no-app-token\n');
      expect(sourced.stdout).toContain('author=unset\n');
      expect(sourced.stdout).toContain('password=no-app-token\n');
    });

    it.each([
      ['it is not attended', { AGENT_QUEUE_ATTENDED: undefined }],
      [
        'it is a launched implement session',
        { AGENT_QUEUE_SESSION_KIND: 'implement' }
      ],
      [
        'it is a launched session marked by its env file',
        { AGENT_QUEUE_ENV_FILE: '/tmp/launch.env' }
      ]
    ])('start does nothing when %s', async (_name, env) => {
      const result = await run('start', env);
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
      expect(readFileSync(claudeEnv, 'utf8')).toBe('');
      expect(requests).toHaveLength(0);
      expect(existsSync(cache)).toBe(false);
    });

    it('start says so when Claude Code gave it no CLAUDE_ENV_FILE', async () => {
      const result = await run('start', { CLAUDE_ENV_FILE: undefined });
      expect(result.status).toBe(0);
      const out = JSON.parse(result.stdout) as { systemMessage: string };
      expect(out.systemMessage).toContain('no app token');
      expect(out.systemMessage).toContain('CLAUDE_ENV_FILE');
    });

    it('end removes the cache and exits 0', async () => {
      writeCache(TOKEN, inMinutes(60));
      const result = await run('end');
      expect(result.status).toBe(0);
      expect(existsSync(cache)).toBe(false);
    });

    it('end ignores a session id that is no plain id', async () => {
      const outside = join(home, 'x.json');
      mkdirSync(home, { recursive: true });
      writeFileSync(outside, '{}');
      const result = await run(
        'end',
        {},
        JSON.stringify({ session_id: '../x' })
      );
      expect(result.status).toBe(0);
      expect(existsSync(outside)).toBe(true);
    });
  });
});
