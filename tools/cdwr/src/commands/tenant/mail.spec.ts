import type { Context } from '../../cli/context';
import { CliError } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { fakeUi } from '../../testing/fake-ui';

import command from './mail';
import type { MailSender, MailSenderReport } from './mail.logic';

const database = vi.hoisted(() => ({
  resolveDatabaseUrl: vi.fn(async () => 'postgres://db'),
  runCmsScript: vi.fn(),
  withDatabase: vi.fn(
    async (url: string, work: (url: string) => Promise<unknown>) => work(url)
  )
}));

vi.mock('../../services/database', () => database);

const ctx: Context = {
  root: '/repo',
  env: {},
  prefs: memoryPrefs(),
  ui: fakeUi([], true),
  flags: {
    yes: false,
    dryRun: false,
    json: false,
    nonInteractive: false,
    verbose: false
  },
  command: 'tenant mail'
};

const own: MailSender = {
  kind: 'own',
  name: 'Moon',
  address: 'noreply@moon.example',
  domain: 'moon.example'
};

const reportsOutcome = (
  outcome: MailSenderReport['outcome'],
  wanted: MailSender
) => {
  const report: MailSenderReport = {
    tenant: { slug: 'moon', name: 'Moon' },
    current: { kind: 'default' },
    wanted,
    outcome
  };
  database.runCmsScript.mockResolvedValue({
    stdout: `TENANT_MAIL_SENDER=${JSON.stringify(report)}\n`
  });
};

const inputs = (overrides: Record<string, unknown>) =>
  ({
    environment: 'production',
    previewApp: undefined,
    tenant: 'moon',
    sender: 'own',
    address: 'noreply@moon.example',
    name: 'Moon',
    domain: undefined,
    ...overrides
  }) as never;

beforeEach(() => {
  database.runCmsScript.mockReset();
  database.resolveDatabaseUrl.mockClear();
  database.withDatabase.mockClear();
});

describe('tenant mail plan', () => {
  it('refuses an invalid own sender before reading the database', async () => {
    const error = await command
      .plan(ctx, inputs({ address: 'not-an-address' }))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CliError);
    expect(database.resolveDatabaseUrl).not.toHaveBeenCalled();
    expect(database.withDatabase).not.toHaveBeenCalled();
    expect(database.runCmsScript).not.toHaveBeenCalled();
  });

  it('runs the script as a dry run with the own sender in its env', async () => {
    reportsOutcome('dry-run', own);

    const plan = await command.plan(ctx, inputs({}));

    expect(database.runCmsScript).toHaveBeenCalledWith(
      '/repo',
      'set-tenant-mail-sender.ts',
      'production',
      {
        MAIL_DATABASE_URL: 'postgres://db',
        MAIL_TENANT_SLUG: 'moon',
        MAIL_SENDER_KIND: 'own',
        MAIL_SENDER_NAME: 'Moon',
        MAIL_SENDER_ADDRESS: 'noreply@moon.example',
        MAIL_SENDER_DOMAIN: 'moon.example',
        MAIL_DRY_RUN: 'true'
      },
      { reports: 'TENANT_MAIL_SENDER' }
    );
    expect(plan.nothing).toBeUndefined();
    expect(plan.data).toMatchObject({ tenant: 'moon', sender: own });
  });

  it('has nothing to do when the sender is already the one wanted', async () => {
    reportsOutcome('unchanged', own);

    const plan = await command.plan(ctx, inputs({}));

    expect(plan.nothing).toContain('already sends from');
  });
});

describe('tenant mail apply', () => {
  const data = {
    environment: 'production',
    databaseUrl: 'postgres://db',
    tenant: 'moon'
  } as const;

  it('writes the own sender and returns the Brevo steps', async () => {
    reportsOutcome('set', own);

    const result = await command.apply(
      ctx,
      { ...data, sender: own },
      inputs({})
    );

    expect(database.runCmsScript.mock.calls[0][3]).toMatchObject({
      MAIL_DRY_RUN: 'false',
      MAIL_SENDER_KIND: 'own'
    });
    expect(result.next?.join('\n')).toContain('brevo._domainkey.moon.example');
  });

  it('writes the default sender with nothing left to do by hand', async () => {
    reportsOutcome('set', { kind: 'default' });

    const result = await command.apply(
      ctx,
      { ...data, sender: { kind: 'default' } },
      inputs({ sender: 'default' })
    );

    expect(database.runCmsScript.mock.calls[0][3]).toMatchObject({
      MAIL_DRY_RUN: 'false',
      MAIL_SENDER_KIND: 'default',
      MAIL_SENDER_ADDRESS: ''
    });
    expect(result.next).toEqual([]);
  });
});
