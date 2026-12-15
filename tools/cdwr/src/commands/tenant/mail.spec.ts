import type { Context } from '../../cli/context';
import { CliError } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { fakeUi } from '../../testing/fake-ui';

import command from './mail';
import { mailboxDns } from './mail-dns.logic';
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

  it('prints one record set for an own sender and a mailbox', async () => {
    reportsOutcome('dry-run', own);

    const plan = await command.plan(ctx, inputs({ mailbox: 'google' }));
    const notes = plan.notes?.join('\n') ?? '';

    expect(notes).toContain(
      'v=spf1 include:_spf.google.com include:spf.brevo.com ~all'
    );
    expect(notes.match(/v=DMARC1/g)).toHaveLength(1);
    expect(plan.json).toMatchObject({
      mailbox: 'google',
      domain: 'moon.example',
      records: expect.arrayContaining([
        expect.objectContaining({ type: 'MX', value: 'smtp.google.com' })
      ])
    });
  });

  it('still prints the records when the sender is unchanged', async () => {
    reportsOutcome('unchanged', own);

    const plan = await command.plan(ctx, inputs({ mailbox: 'fastmail' }));

    expect(plan.nothing).toBeUndefined();
    expect(plan.steps[0]).toContain('(unchanged)');
    expect(plan.notes?.join('\n')).toContain('fm1._domainkey.moon.example');
    expect(plan.data).toMatchObject({ unchanged: true });
  });

  it('prints a mailbox on the domain given with the default sender', async () => {
    reportsOutcome('dry-run', { kind: 'default' });

    const plan = await command.plan(
      ctx,
      inputs({
        sender: 'default',
        address: undefined,
        name: undefined,
        mailbox: 'zoho',
        domain: 'Sun.Example'
      })
    );

    expect(plan.json).toMatchObject({ domain: 'sun.example' });
    expect(plan.notes?.join('\n')).toContain('v=spf1 include:zohomail.eu ~all');
  });

  it.each([
    [undefined, 'needs the domain'],
    ['not a domain', 'is not a domain name']
  ])(
    'refuses a mailbox with the default sender and domain %s',
    async (domain, message) => {
      const error = await command
        .plan(
          ctx,
          inputs({
            sender: 'default',
            address: undefined,
            name: undefined,
            mailbox: 'google',
            domain
          })
        )
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(CliError);
      expect((error as Error).message).toContain(message);
      expect(database.runCmsScript).not.toHaveBeenCalled();
    }
  );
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

  it('skips the write of an unchanged sender and returns the records', async () => {
    const dns = mailboxDns('moon.example', 'improvmx', true);

    const result = await command.apply(
      ctx,
      { ...data, sender: own, dns, unchanged: true },
      inputs({ mailbox: 'improvmx' })
    );

    expect(database.runCmsScript).not.toHaveBeenCalled();
    expect(result.next?.join('\n')).toContain('mx1.improvmx.com');
    expect(result.next?.join('\n').match(/v=DMARC1/g)).toHaveLength(1);
  });
});
