import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const shell = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../../services/shell', () => ({ run: shell.run }));

const URL = 'https://x.supabase.co';
const env = { AGENT_SUPABASE_URL: URL, AGENT_SUPABASE_ANON_KEY: 'sb_anon' };

const MERGE = 'a'.repeat(40);
const OLDER = 'c'.repeat(40);

const tenants = [
  {
    key: '_shared',
    apps: [
      {
        app: 'cdwr-cms',
        machines: [{ id: 'm1', state: 'started', sha: MERGE }]
      },
      {
        app: 'cdwr-cms-moon',
        machines: [{ id: 'm2', state: 'started', sha: OLDER }]
      },
      { app: 'cdwr-cms-pr-9', machines: [] }
    ]
  }
];
const queue = [
  { host: 'nuc', deploy: { tag: `sha-${OLDER.slice(0, 7)}`, phase: 'ok' } }
];

const prs = [
  {
    number: 7,
    mergedAt: '2026-12-15T10:00:00Z',
    mergeCommit: { oid: MERGE },
    body: 'Closes COD-12'
  },
  {
    number: 8,
    mergedAt: '2026-12-15T11:00:00Z',
    mergeCommit: { oid: 'd'.repeat(40) },
    body: 'Closes COD-120'
  }
];

describe('agent deployed', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let out: string[];
  let ui: ReturnType<typeof fakeUi>;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockReset()
      .mockImplementation(async (url) =>
        Response.json(String(url).includes('tenant_state') ? tenants : queue)
      );
    shell.run.mockReset().mockImplementation(async (_bin, args: string[]) => {
      const text = args.join(' ');
      if (text.startsWith('pr list')) {
        return { stdout: JSON.stringify(prs), stderr: '' };
      }
      if (text.includes('/compare/')) {
        const running = text.split('...')[1]?.split(' ')[0];
        return {
          stdout: running === MERGE ? 'identical' : 'behind',
          stderr: ''
        };
      }
      if (text.includes('/actions/')) {
        return { stdout: '[]', stderr: '' };
      }
      return { stdout: '2026-12-15T10:00:00Z', stderr: '' };
    });
    out = [];
    ui = fakeUi([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function deployed(argv: string[], vars: Record<string, string> = env) {
    const command = (await import('./deployed')).default;
    return runCommand({
      name: 'agent deployed',
      command,
      argv,
      root: '/ws/codeware',
      env: vars,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text: string) => out.push(text)
    });
  }

  it('answers from the merged PR of the ticket', async () => {
    const exit = await deployed(['--ticket', 'cod-12', '--yes', '--json']);
    expect(exit).toBe(EXIT.ok);
    const result = JSON.parse(out.join('')).result;
    expect(result).toMatchObject({
      ticket: 'COD-12',
      pr: 7,
      sha: MERGE,
      mergedAt: '2026-12-15T10:00:00Z',
      done: true
    });
    expect(
      result.targets.map((t: { target: string; state: string }) => [
        t.target,
        t.state
      ])
    ).toEqual([
      ['cdwr-cms', 'live'],
      ['cdwr-cms-moon', 'not affected'],
      ['agent image (nuc)', 'not affected']
    ]);
  });

  it('takes --sha without reading the PR', async () => {
    const exit = await deployed([
      '--sha',
      MERGE,
      '--merged-at',
      '2026-12-15T10:00:00Z',
      '--yes',
      '--json'
    ]);
    expect(exit).toBe(EXIT.ok);
    const calls = shell.run.mock.calls.map((c) => (c[1] as string[]).join(' '));
    expect(calls.some((c) => c.startsWith('pr list'))).toBe(false);
    expect(calls.some((c) => c.includes('/commits/'))).toBe(false);
    expect(JSON.parse(out.join('')).result).toMatchObject({
      ticket: null,
      pr: null,
      sha: MERGE
    });
  });

  it('fails clearly when the ticket has no merged PR', async () => {
    const exit = await deployed(['--ticket', 'COD-99', '--yes', '--json']);
    expect(exit).not.toBe(EXIT.ok);
    expect(JSON.parse(out.join('')).error.message).toContain(
      'COD-99 has no merged PR'
    );
  });

  it('names the missing variables', async () => {
    const exit = await deployed(['--ticket', 'COD-12', '--yes'], {});
    expect(exit).not.toBe(EXIT.ok);
    expect(ui.printed.error.join(' ')).toContain('AGENT_SUPABASE_URL');
    expect(ui.printed.error.join(' ')).toContain('AGENT_SUPABASE_ANON_KEY');
  });

  it('takes the service key when the anon key is not set', async () => {
    const exit = await deployed(['--sha', MERGE, '--yes', '--json'], {
      AGENT_SUPABASE_URL: URL,
      AGENT_SUPABASE_SERVICE_KEY: 'sb_service'
    });
    expect(exit).toBe(EXIT.ok);
  });

  it('makes a target unknown when its compare fails', async () => {
    shell.run.mockImplementation(async (_bin, args: string[]) => {
      const text = args.join(' ');
      if (text.includes('/compare/')) throw new Error('HTTP 404');
      return { stdout: '[]', stderr: '' };
    });
    const exit = await deployed(['--sha', MERGE, '--yes', '--json']);
    expect(exit).toBe(EXIT.ok);
    const states = JSON.parse(out.join('')).result.targets.map(
      (t: { state: string }) => t.state
    );
    expect(states).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('compares a later run with the merge before it counts as recovery', async () => {
    const NEWER = 'b'.repeat(40);
    const fly = (conclusion: string, createdAt: string, headSha: string) => ({
      path: '.github/workflows/fly-deployment.yml',
      event: 'push',
      status: 'completed',
      conclusion,
      url: `https://github.com/x/${conclusion}`,
      createdAt,
      headSha
    });
    const run = async (contained: string) => {
      shell.run.mockImplementation(async (_bin, args: string[]) => {
        const text = args.join(' ');
        if (text.includes('/compare/')) {
          const running = text.split('...')[1]?.split(' ')[0];
          return {
            stdout:
              running === MERGE
                ? 'identical'
                : running === NEWER
                  ? contained
                  : 'behind',
            stderr: ''
          };
        }
        if (text.includes('head_sha=')) {
          return {
            stdout: JSON.stringify([
              fly('failure', '2026-12-15T10:01:00Z', MERGE)
            ]),
            stderr: ''
          };
        }
        if (text.includes('/workflows/')) {
          return {
            stdout: JSON.stringify([
              fly('success', '2026-12-15T11:00:00Z', NEWER)
            ]),
            stderr: ''
          };
        }
        return { stdout: '[]', stderr: '' };
      });
      out = [];
      await deployed([
        '--sha',
        MERGE,
        '--merged-at',
        '2026-12-15T10:00:00Z',
        '--yes',
        '--json'
      ]);
      return JSON.parse(out.join('')).result.targets.find(
        (t: { target: string }) => t.target === 'cdwr-cms-moon'
      ).state;
    };
    expect(await run('ahead')).toBe('not affected');
    expect(await run('diverged')).toBe('failed');
  });
});
