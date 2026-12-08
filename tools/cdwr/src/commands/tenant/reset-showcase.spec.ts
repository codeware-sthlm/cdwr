import type { Context } from '../../cli/context';
import { CliError } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { fakeUi } from '../../testing/fake-ui';

import command from './reset-showcase';
import { SHOWCASE_SLUGS } from './reset-showcase.logic';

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
  command: 'tenant reset-showcase'
};

describe('reset-showcase', () => {
  it('offers only the showcases', async () => {
    const choices = await command.inputs.tenant.choices?.(ctx, {});

    expect(choices?.map(({ value }: { value: string }) => value)).toEqual(
      SHOWCASE_SLUGS
    );
  });

  it('is destructive, so it confirms', () => {
    expect(command.danger).toBe('destructive');
  });

  describe('a report that is not a reset', () => {
    const planWith = (report: object) => {
      database.runCmsScript.mockResolvedValue({
        stdout: `RESET_REPORT=${JSON.stringify(report)}\n`
      });
      return command.plan(ctx, {
        environment: 'production',
        previewApp: undefined,
        tenant: 'resor'
      } as never);
    };

    it.each([
      [{ slug: 'resor', status: 'failed', error: 'boom' }, 'failed: boom'],
      [
        { slug: 'resor', status: 'not-provisioned' },
        'is not provisioned in production'
      ],
      [
        { slug: 'resor', status: 'not-a-showcase' },
        'is not flagged as a showcase'
      ],
      [{ slug: 'resor', status: 'busy' }, 'Another reset of the showcases']
    ])('throws a CliError for %j', async (report, message) => {
      const error = await planWith(report).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).message).toContain(message);
    });
  });
});
