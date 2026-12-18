import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applyDefaultSender } from './apply-default-sender';

type Args = Parameters<typeof applyDefaultSender>;

const logger = { error: vi.fn() };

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
  data: Record<string, unknown> = { form: 3, tenant: 7 }
) =>
  applyDefaultSender(
    emails as Args[0],
    {
      data,
      req: { payload: { logger, findByID } }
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

  it('leaves the sender to the adapter when the form has none', async () => {
    const [result] = await invoke([noSender]);

    expect(result).not.toHaveProperty('from');
    expect(result).toEqual({
      replyTo: undefined,
      to: 'cloud@codeware.se',
      subject: 'New message'
    });
  });

  it('uses the workspace sender when it is on its own domain', async () => {
    readsFor(ownSender);

    const [result] = await invoke([noSender]);

    expect(result).toMatchObject({
      from: '"Fjord Tours" <hello@fjord.example>',
      replyTo: '"Fjord Tours" <hello@fjord.example>'
    });
  });

  it('leaves the sender to the adapter for a workspace on the default sender', async () => {
    const [result] = await invoke([noSender]);

    expect(result).not.toHaveProperty('from');
  });

  it('leaves a sender the form set alone, without reading anything', async () => {
    const withSender = { ...noSender, from: 'sales@codeware.se' };

    expect(await invoke([withSender])).toEqual([withSender]);
    expect(findByID).not.toHaveBeenCalled();
  });

  it('leaves the sender to the adapter when the tenant cannot be read', async () => {
    findByID.mockRejectedValue(new Error('connection reset'));

    const [result] = await invoke([noSender]);

    expect(result).not.toHaveProperty('from');
  });

  it('leaves the sender to the adapter when the submission names no tenant', async () => {
    readsFor(ownSender);

    const [result] = await invoke([noSender], {});

    expect(result).not.toHaveProperty('from');
    expect(findByID).not.toHaveBeenCalled();
  });

  it('keeps a reply-to the form set', async () => {
    const [result] = await invoke([
      { ...noSender, replyTo: 'ask@codeware.se' }
    ]);
    expect(result).not.toHaveProperty('from');
    expect(result).toMatchObject({ replyTo: 'ask@codeware.se' });
  });

  describe('the visitor as Reply-To', () => {
    const submission = (email: unknown) => ({
      form: 3,
      tenant: 7,
      submissionData: [
        { field: 'name', value: 'Ada' },
        { field: 'email', value: email }
      ]
    });

    it('replies to the visitor from the default sender', async () => {
      const [result] = await invoke(
        [noSender],
        submission(' Ada@Visitor.example ')
      );

      expect(result).not.toHaveProperty('from');
      expect(result).toMatchObject({ replyTo: 'ada@visitor.example' });
    });

    it('replies to the visitor from the workspace sender', async () => {
      readsFor(ownSender);

      const [result] = await invoke(
        [noSender],
        submission('ada@visitor.example')
      );

      expect(result).toMatchObject({
        from: '"Fjord Tours" <hello@fjord.example>',
        replyTo: 'ada@visitor.example'
      });
    });

    it('keeps a reply-to the form set', async () => {
      const [result] = await invoke(
        [{ ...noSender, replyTo: 'ask@codeware.se' }],
        submission('ada@visitor.example')
      );

      expect(result).toMatchObject({ replyTo: 'ask@codeware.se' });
    });

    it('replies to a visitor whose address is a suffix of the recipient', async () => {
      const [result] = await invoke(
        [{ ...noSender, to: 'Lisa <lisa@moon.example>' }],
        submission('a@moon.example')
      );

      expect(result).toMatchObject({ replyTo: 'a@moon.example' });
    });

    it('keeps the sender on a named confirmation to the visitor', async () => {
      const [result] = await invoke(
        [{ ...noSender, to: 'Ada <Ada@visitor.example>' }],
        submission('ada@visitor.example')
      );

      expect(result).not.toHaveProperty('from');
      expect(result.replyTo).toBeUndefined();
    });

    it('keeps the sender on a confirmation to the visitor', async () => {
      const [result] = await invoke(
        [{ ...noSender, to: 'Ada@visitor.example' }],
        submission('ada@visitor.example')
      );

      expect(result).not.toHaveProperty('from');
      expect(result.replyTo).toBeUndefined();
    });

    it.each([
      'not an address',
      'ada@visitor.example\r\nBcc: x@evil.example',
      '<ada@visitor.example>',
      42
    ])('ignores an email field of %j', async (email) => {
      const [result] = await invoke([noSender], submission(email));

      expect(result).not.toHaveProperty('from');
      expect(result.replyTo).toBeUndefined();
    });

    it('leaves a form with its own sender alone', async () => {
      const withSender = {
        ...noSender,
        from: 'sales@codeware.se',
        replyTo: 'sales@codeware.se'
      };

      expect(
        await invoke([withSender], submission('ada@visitor.example'))
      ).toEqual([withSender]);
    });
  });
});
