import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const folder = (path: string, secrets: Record<string, string>) => ({
  path,
  secrets: Object.entries(secrets).map(([secretKey, secretValue]) => ({
    secretKey,
    secretValue,
    secretPath: path,
    secretMetadata: []
  }))
});

vi.mock('../../services/infisical', () => ({
  readFolders: vi.fn(),
  readTenantDeployments: vi.fn().mockResolvedValue(
    new Map([
      ['moon', [{ app: 'cms', secrets: {} }]],
      ['sun', [{ app: 'cms', secrets: {} }]]
    ])
  ),
  mask: () => '••••'
}));

interface Result {
  deployed: boolean;
  reason?: string;
  rows?: Array<{ key: string; value: string }>;
  warnings?: string[];
}

const run = async (tenant: string, ...extra: string[]) => {
  const command = (await import('./deploy-config')).default;
  const stdout: string[] = [];
  const code = await runCommand({
    name: 'infisical deploy-config',
    command,
    argv: [
      '--env',
      'production',
      '--tenant',
      tenant,
      '--app',
      'cms',
      '--json',
      ...extra
    ],
    root: '/repo',
    env: {},
    prefs: memoryPrefs(),
    interactive: false,
    ui: fakeUi([], false),
    history: () => undefined,
    stdout: (t) => stdout.push(t)
  });
  return {
    code,
    result: (JSON.parse(stdout[0] ?? '{}') as { result: Result }).result
  };
};

const valueOf = (result: Result, key: string) =>
  result.rows?.find((r) => r.key === key)?.value;

describe('infisical deploy-config', () => {
  it('masks values by default and reveals them with --reveal', async () => {
    const { readFolders } = await import('../../services/infisical');
    vi.mocked(readFolders).mockResolvedValue([
      folder('/tenants/moon/apps/cms', {
        DEPLOY_ENABLED: 'true',
        PUBLIC_URL: 'https://moon.example.com'
      })
    ] as never);

    const masked = await run('moon');
    expect(masked.code).toBe(EXIT.ok);
    expect(readFolders).toHaveBeenCalledWith('production', '/tenants');
    expect(masked.result.deployed).toBe(true);
    expect(valueOf(masked.result, 'PUBLIC_URL')).toBe('••••');

    const revealed = await run('moon', '--reveal');
    expect(valueOf(revealed.result, 'PUBLIC_URL')).toBe(
      'https://moon.example.com'
    );
  });

  it('warns on a half Turnstile pair', async () => {
    const { readFolders } = await import('../../services/infisical');
    vi.mocked(readFolders).mockResolvedValue([
      folder('/tenants/moon/apps/cms', {
        DEPLOY_ENABLED: 'true',
        TURNSTILE_SITE_KEY: 'site-key-value'
      })
    ] as never);

    const { result } = await run('moon');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toContain('TURNSTILE_SECRET_KEY');
  });

  it('reports a skipped folder as not deployed with the reason', async () => {
    const { readFolders } = await import('../../services/infisical');
    vi.mocked(readFolders).mockResolvedValue([
      folder('/tenants/sun/apps/cms', { PUBLIC_URL: 'https://sun.example.com' })
    ] as never);

    const { code, result } = await run('sun');
    expect(code).toBe(EXIT.ok);
    expect(result.deployed).toBe(false);
    expect(result.reason).toBeTruthy();
  });
});
