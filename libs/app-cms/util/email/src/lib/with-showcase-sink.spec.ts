import type { EmailAdapter } from 'payload';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { withShowcaseSink } from './with-showcase-sink';

const SINK = 'showcase@codeware.se';

const logger = { error: vi.fn() };
const payload = { logger } as unknown as Parameters<EmailAdapter>[0]['payload'];

const sendEmail = vi.fn();

const fakeAdapter: EmailAdapter = () => ({
  name: 'fake',
  defaultFromAddress: 'no-reply@codeware.se',
  defaultFromName: 'Codeware',
  sendEmail
});

const message = {
  from: 'no-reply@codeware.se',
  to: ['visitor@example.com', { name: 'Two', address: 'two@example.com' }],
  cc: 'cc@example.com',
  bcc: ['bcc@example.com'],
  subject: 'New message',
  html: '<p>Hi</p>',
  headers: { 'X-Other': 'kept' }
};

/** The adapter wrapped, built the way Payload builds it */
const build = async (
  isShowcase: (p: typeof payload) => Promise<boolean>,
  adapter: EmailAdapter | Promise<EmailAdapter> = fakeAdapter,
  sink: (p: typeof payload) => Promise<string> = async () => SINK
) => {
  const factory = await Promise.resolve(
    withShowcaseSink(adapter, { sink, isShowcase })
  );
  return factory({ payload });
};

/** The message the inner adapter was handed */
const sent = () => sendEmail.mock.calls[0][0];

describe('withShowcaseSink', () => {
  beforeEach(() => {
    sendEmail.mockReset().mockResolvedValue({ id: 'sent' });
    logger.error.mockClear();
  });

  it('sends a showcase message to the sink', async () => {
    const adapter = await build(async () => true);

    await expect(adapter.sendEmail(message)).resolves.toEqual({ id: 'sent' });
    expect(sent().to).toBe(SINK);
  });

  it('drops cc and bcc but keeps the rest of the message', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail(message);

    expect(sent().cc).toBeUndefined();
    expect(sent().bcc).toBeUndefined();
    expect(sent()).toMatchObject({
      from: 'no-reply@codeware.se',
      html: '<p>Hi</p>'
    });
  });

  it('prefixes the subject', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail(message);

    expect(sent().subject).toBe('[showcase] New message');
  });

  it('lists the original recipients in a header, keeping the others', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail(message);

    expect(sent().headers).toEqual({
      'X-Other': 'kept',
      'X-Showcase-Original-To':
        'visitor@example.com, two@example.com, cc@example.com, bcc@example.com'
    });
  });

  it('adds the header to a list of headers', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail({
      ...message,
      headers: [{ key: 'X-Other', value: 'kept' }]
    });

    expect(sent().headers).toEqual([
      { key: 'X-Other', value: 'kept' },
      {
        key: 'X-Showcase-Original-To',
        value:
          'visitor@example.com, two@example.com, cc@example.com, bcc@example.com'
      }
    ]);
  });

  it('passes a message through untouched when it is not a showcase', async () => {
    const adapter = await build(async () => false);
    await adapter.sendEmail(message);

    expect(sent()).toBe(message);
  });

  it('wraps a promised adapter', async () => {
    const adapter = await build(async () => true, Promise.resolve(fakeAdapter));
    await adapter.sendEmail(message);

    expect(sent().to).toBe(SINK);
  });

  it('asks on every send, since the flag can be set after boot', async () => {
    const isShowcase = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const adapter = await build(isShowcase);

    await adapter.sendEmail(message);
    await adapter.sendEmail(message);

    expect(sendEmail.mock.calls[0][0]).toBe(message);
    expect(sendEmail.mock.calls[1][0].to).toBe(SINK);
  });

  it('leaves the mail alone and logs when the first check throws', async () => {
    const err = new Error('db down');
    const adapter = await build(async () => {
      throw err;
    });
    await adapter.sendEmail(message);

    expect(sent()).toBe(message);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err }));
  });

  it('keeps the last answer when a later check throws', async () => {
    const isShowcase = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('db down'));
    const adapter = await build(isShowcase);

    await adapter.sendEmail(message);
    await adapter.sendEmail(message);

    expect(sendEmail.mock.calls[0][0].to).toBe(SINK);
    expect(sendEmail.mock.calls[1][0].to).toBe(SINK);
  });

  it('asks for the sink on every showcase send', async () => {
    const sink = vi
      .fn()
      .mockResolvedValueOnce('one@example.com')
      .mockResolvedValue('two@example.com');
    const adapter = await build(async () => true, fakeAdapter, sink);

    await adapter.sendEmail(message);
    await adapter.sendEmail(message);

    expect(sendEmail.mock.calls[0][0].to).toBe('one@example.com');
    expect(sendEmail.mock.calls[1][0].to).toBe('two@example.com');
  });

  it('never asks for the sink when it is not a showcase', async () => {
    const sink = vi.fn();
    const adapter = await build(async () => false, fakeAdapter, sink);
    await adapter.sendEmail(message);

    expect(sink).not.toHaveBeenCalled();
  });

  it('falls back to the default sink and logs when the sink throws', async () => {
    const err = new Error('db down');
    const adapter = await build(
      async () => true,
      fakeAdapter,
      async () => {
        throw err;
      }
    );
    await adapter.sendEmail(message);

    expect(sent().to).toBe('showcase@codeware.se');
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err }));
  });

  it('drops an explicit envelope', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail({
      ...message,
      envelope: { from: 'a@b.se', to: ['visitor@example.com'] }
    });

    expect(sent().envelope).toBeUndefined();
  });

  it('drops a reply-to, which may be an address a visitor typed', async () => {
    const adapter = await build(async () => true);
    await adapter.sendEmail({ ...message, replyTo: 'visitor@example.com' });

    expect(sent().replyTo).toBeUndefined();
  });

  it.each([
    ['an object', { 'reply-to': 'visitor@example.com', 'X-Keep': 'yes' }],
    [
      'an array',
      [
        { key: 'Reply-To', value: 'visitor@example.com' },
        { key: 'X-Keep', value: 'yes' }
      ]
    ],
    [
      'a map',
      new Map([
        ['REPLY-TO', 'visitor@example.com'],
        ['X-Keep', 'yes']
      ])
    ]
  ])('drops a Reply-To header given as %s', async (_, headers) => {
    const adapter = await build(async () => true);
    await adapter.sendEmail({ ...message, headers } as never);

    const sentHeaders = JSON.stringify(sent().headers);
    expect(sentHeaders).not.toMatch(/reply-to/i);
    expect(sentHeaders).toContain('X-Keep');
  });
});
