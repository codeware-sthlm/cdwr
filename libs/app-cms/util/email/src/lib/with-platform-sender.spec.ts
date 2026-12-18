import type { EmailAdapter } from 'payload';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  isStaticDefaultSender,
  withPlatformSender
} from './with-platform-sender';

const logger = { error: vi.fn() };
const payload = { logger } as unknown as Parameters<EmailAdapter>[0]['payload'];

const sendEmail = vi.fn();

const fakeAdapter: EmailAdapter = () => ({
  name: 'fake',
  defaultFromAddress: 'static@codeware.se',
  defaultFromName: 'Static',
  sendEmail
});

const message = { to: 'a@b.se', subject: 'Hi' };

type Sender = Parameters<typeof withPlatformSender>[1]['sender'];

const build = async (
  sender: Sender,
  adapter: EmailAdapter | Promise<EmailAdapter> = fakeAdapter
) => {
  const factory = await Promise.resolve(
    withPlatformSender(adapter, { sender, fallbackName: 'Fallback' })
  );
  return factory({ payload });
};

/** The message the inner adapter was handed */
const sent = () => sendEmail.mock.calls[0][0];

describe('withPlatformSender', () => {
  beforeEach(() => {
    sendEmail.mockReset().mockResolvedValue({ id: 'sent' });
    logger.error.mockClear();
  });

  const platform = async () => ({
    address: 'hello@codeware.se',
    name: 'Codeware'
  });

  it('fills in the sender when from is absent', async () => {
    const adapter = await build(platform);

    await expect(adapter.sendEmail(message)).resolves.toEqual({ id: 'sent' });
    expect(sent()).toEqual({
      ...message,
      from: '"Codeware" <hello@codeware.se>'
    });
  });

  it('fills in the sender when from is undefined or null', async () => {
    const adapter = await build(platform);

    await adapter.sendEmail({ ...message, from: undefined });
    await adapter.sendEmail({ ...message, from: null as never });

    expect(sendEmail.mock.calls[0][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
    expect(sendEmail.mock.calls[1][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
  });

  it('leaves an explicit from untouched', async () => {
    const sender = vi.fn(platform);
    const adapter = await build(sender);
    const withFrom = { ...message, from: 'sales@codeware.se' };

    await adapter.sendEmail(withFrom);

    expect(sent()).toEqual(withFrom);
    expect(sender).not.toHaveBeenCalled();
  });

  it("replaces Payload's own static default from", async () => {
    const adapter = await build(platform);

    await adapter.sendEmail({
      ...message,
      from: '"Codeware CMS" <no-reply@localhost>'
    });
    await adapter.sendEmail({ ...message, from: '' });

    expect(sendEmail.mock.calls[0][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
    expect(sendEmail.mock.calls[1][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
  });

  it("replaces the wrapped adapter's own default from", async () => {
    const ethereal: EmailAdapter = () => ({
      name: 'ethereal-fallback',
      defaultFromAddress: 'dev@ethereal.email',
      defaultFromName: 'Dev',
      sendEmail
    });
    const adapter = await build(platform, ethereal);

    await adapter.sendEmail({ ...message, from: '"X" <dev@ethereal.email>' });
    await adapter.sendEmail({
      ...message,
      from: '"X" <no-reply@localhost>'
    });

    expect(sendEmail.mock.calls[0][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
    expect(sendEmail.mock.calls[1][0].from).toBe(
      '"Codeware" <hello@codeware.se>'
    );
  });

  it('leaves a real from with a name untouched', async () => {
    const adapter = await build(platform);
    const from = '"Sales" <sales@codeware.se>';

    await adapter.sendEmail({ ...message, from });

    expect(sent().from).toBe(from);
  });

  it('uses the fallbacks when the platform has no sender', async () => {
    const adapter = await build(async () => ({ address: null, name: null }));

    await adapter.sendEmail(message);

    expect(sent().from).toBe('"Fallback" <no-reply@localhost>');
  });

  it('logs and uses the fallbacks when reading the sender throws', async () => {
    const adapter = await build(() => Promise.reject(new Error('db down')));

    await adapter.sendEmail(message);

    expect(sent().from).toBe('"Fallback" <no-reply@localhost>');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ msg: expect.stringContaining('[email]') })
    );
  });

  it('wraps an adapter promise', async () => {
    const adapter = await build(platform, Promise.resolve(fakeAdapter));

    await adapter.sendEmail(message);

    expect(sent().from).toBe('"Codeware" <hello@codeware.se>');
  });
});

describe('isStaticDefaultSender', () => {
  it.each([
    [undefined, true],
    [null, true],
    ['', true],
    ['no-reply@localhost', true],
    ['NO-Reply@Localhost', true],
    ['"Name" <no-reply@localhost>', true],
    ['"Name" <No-Reply@LOCALHOST>', true],
    ['dev@ethereal.email', true],
    ['"X" <Dev@Ethereal.email>', true],
    ['sales@codeware.se', false],
    ['"Sales" <sales@codeware.se>', false],
    ['"no-reply@localhost" <sales@codeware.se>', false]
  ])('%j -> %s', (from, expected) => {
    expect(isStaticDefaultSender(from, 'dev@ethereal.email')).toBe(expected);
  });
});
