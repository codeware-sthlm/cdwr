import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applyDefaultSender } from './apply-default-sender';

type Args = Parameters<typeof applyDefaultSender>;

const logger = { error: vi.fn() };

/** A fully configured email adapter */
const configured = {
  defaultFromAddress: 'no-reply@codeware.se',
  defaultFromName: 'Codeware'
};

const ownSender = {
  mailSender: {
    kind: 'own',
    name: 'Fjord Tours',
    address: 'hello@fjord.example'
  }
};

/** The tenant read; the submission belongs to tenant 7 */
const findByID = vi.fn();
const readsFor = (tenant: Record<string, unknown>) =>
  findByID.mockResolvedValue(tenant);

const invoke = (
  emails: Array<Record<string, unknown>>,
  email: Record<string, unknown> | undefined = configured,
  data: Record<string, unknown> = { form: 3, tenant: 7 }
) =>
  applyDefaultSender(
    emails as Args[0],
    {
      data,
      req: { payload: { email, logger, findByID } }
    } as unknown as Args[1]
  );

/** What the plugin builds when a form leaves `emailFrom` empty */
const noSender = {
  from: undefined,
  replyTo: undefined,
  to: 'cloud@codeware.se',
  subject: 'New message'
};

describe('applyDefaultSender', () => {
  beforeEach(() => {
    findByID.mockReset();
    logger.error.mockClear();
    readsFor({ mailSender: { kind: 'default' } });
  });

  it('fills in the configured sender when the form has none', async () => {
    expect(await invoke([noSender])).toEqual([
      {
        ...noSender,
        from: 'Codeware <no-reply@codeware.se>',
        replyTo: 'Codeware <no-reply@codeware.se>'
      }
    ]);
  });

  it('uses the workspace sender when it is on its own domain', async () => {
    readsFor(ownSender);

    const [result] = await invoke([noSender]);

    expect(result).toMatchObject({
      from: '"Fjord Tours" <hello@fjord.example>',
      replyTo: '"Fjord Tours" <hello@fjord.example>'
    });
  });

  it('falls back to the default for a workspace on the default sender', async () => {
    const [result] = await invoke([noSender]);

    expect(result).toMatchObject({ from: 'Codeware <no-reply@codeware.se>' });
  });

  it('leaves a sender the form set alone, without reading anything', async () => {
    const withSender = { ...noSender, from: 'sales@codeware.se' };

    expect(await invoke([withSender])).toEqual([withSender]);
    expect(findByID).not.toHaveBeenCalled();
  });

  it('falls back to the default when the tenant cannot be read', async () => {
    findByID.mockRejectedValue(new Error('connection reset'));

    const [result] = await invoke([noSender]);

    expect(result).toMatchObject({ from: 'Codeware <no-reply@codeware.se>' });
  });

  it('uses the default when the submission names no tenant', async () => {
    readsFor(ownSender);

    const [result] = await invoke([noSender], configured, {});

    expect(result).toMatchObject({ from: 'Codeware <no-reply@codeware.se>' });
    expect(findByID).not.toHaveBeenCalled();
  });

  it('keeps a reply-to the form set', async () => {
    const [result] = await invoke([
      { ...noSender, replyTo: 'ask@codeware.se' }
    ]);
    expect(result).toMatchObject({
      from: 'Codeware <no-reply@codeware.se>',
      replyTo: 'ask@codeware.se'
    });
  });

  it('omits the name when only an address is configured', async () => {
    const [result] = await invoke([noSender], {
      defaultFromAddress: 'no-reply@codeware.se'
    });
    expect(result).toMatchObject({ from: 'no-reply@codeware.se' });
  });

  it('reports the misconfiguration when no sender is configured either', async () => {
    // An adapter configured without a sender yields an empty address —
    // sending it as `Codeware <>` would only fail further downstream
    expect(await invoke([noSender], { defaultFromAddress: '' })).toEqual([
      noSender
    ]);
    expect(logger.error).toHaveBeenCalled();
  });

  it('handles an email adapter not being configured at all', async () => {
    const result = await applyDefaultSender(
      [noSender] as Args[0],
      {
        data: {},
        req: { payload: { logger, findByID } }
      } as unknown as Args[1]
    );
    expect(result).toEqual([noSender]);
  });
});
