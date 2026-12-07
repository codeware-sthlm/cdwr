import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const flyMock = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock('../../services/fly', () => ({ fly: () => flyMock }));

const KEY = 'sb_secret_abc';
const URL = 'https://x.supabase.co';
const env = { AGENT_SUPABASE_URL: URL, AGENT_SUPABASE_SERVICE_KEY: KEY };

const AT = '2026-12-07T00:40:00.123+00:00';
const stored = [
  {
    key: '_shared',
    at: AT,
    apps: [{ app: 'cdwr-cms', kind: 'cms', machines: [] }]
  },
  {
    key: 'acme',
    at: AT,
    apps: [{ app: 'cdwr-cms-acme', kind: 'cms', machines: [] }]
  }
];

describe('agent platform-machines', () => {
  let ui: ReturnType<typeof fakeUi>;
  const fetchMock = vi.fn<typeof fetch>();
  let patch: (init?: RequestInit) => Response;
  const patched = () =>
    fetchMock.mock.calls.filter((c) => c[1]?.method === 'PATCH');

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    patch = () => new Response(null, { status: 204 });
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === 'GET' ? Response.json(stored) : patch(init)
    );
    flyMock.status.mockReset().mockResolvedValue({
      machines: [{ id: 'm1', state: 'started', region: 'arn' }]
    });
    ui = fakeUi([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function machines(argv: string[], vars: Record<string, string>) {
    const command = (await import('./platform-machines')).default;
    return runCommand({
      name: 'agent platform-machines',
      command,
      argv,
      root: '/ws/codeware',
      env: vars,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: () => undefined
    });
  }

  it('does nothing without the Supabase environment', async () => {
    const exit = await machines(['--yes'], {});
    expect(exit).toBe(EXIT.ok);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(flyMock.status).not.toHaveBeenCalled();
  });

  it('patches only the apps of each touched row', async () => {
    const exit = await machines(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${URL}/rest/v1/tenant_state?select=key,at,apps`
    );
    // only while the row's at is the one read, so a platform-record write in between wins
    const at = encodeURIComponent(AT);
    expect(patched().map((c) => c[0])).toEqual([
      `${URL}/rest/v1/tenant_state?key=eq._shared&at=eq.${at}`,
      `${URL}/rest/v1/tenant_state?key=eq.acme&at=eq.${at}`
    ]);
    const [, init] = patched()[0] ?? [];
    expect(init?.headers).toMatchObject({
      apikey: KEY,
      Prefer: 'return=minimal'
    });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['apps']);
    expect(body['apps']).toMatchObject([
      { app: 'cdwr-cms', machines: [{ id: 'm1' }] }
    ]);
  });

  it('reads only the apps given by --app, and warns about one not stored', async () => {
    const exit = await machines(
      ['--yes', '--json', '--app', 'cdwr-cms-acme,cdwr-gone'],
      env
    );
    expect(exit).toBe(EXIT.ok);
    expect(flyMock.status).toHaveBeenCalledTimes(1);
    expect(flyMock.status).toHaveBeenCalledWith({ app: 'cdwr-cms-acme' });
    expect(patched()).toHaveLength(1);
    expect(ui.printed.warn.some((w) => w.includes('cdwr-gone'))).toBe(true);
  });

  it('patches nothing when no app was found on Fly', async () => {
    flyMock.status.mockResolvedValue(null);
    const exit = await machines(['--yes', '--json'], env);
    expect(exit).toBe(EXIT.ok);
    expect(patched()).toHaveLength(0);
  });

  it('fails when Supabase refuses the patch, without printing the key', async () => {
    patch = () => new Response('nope', { status: 401 });
    const exit = await machines(['--yes'], env);
    expect(exit).toBe(EXIT.failed);
    expect(JSON.stringify(ui.printed)).not.toContain(KEY);
  });
});
