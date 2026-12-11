import * as Sentry from '@sentry/nextjs';
import type { EmailAdapter, SendEmailOptions } from 'payload';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { failureCode, withDeliveryReporting } from './with-delivery-reporting';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const logger = { error: vi.fn(), warn: vi.fn() };
const payload = { logger } as unknown as Parameters<EmailAdapter>[0]['payload'];

/** A minimal adapter, its `sendEmail` swappable per test */
const fakeAdapter =
  (sendEmail: EmailAdapter['sendEmail']): EmailAdapter =>
  () => ({
    name: 'fake',
    defaultFromAddress: 'no-reply@codeware.se',
    defaultFromName: 'Codeware',
    sendEmail
  });

const message = { to: 'cloud@codeware.se', subject: 'New message' };

describe('failureCode', () => {
  it('prefers the SMTP response code', () => {
    expect(failureCode({ responseCode: 550, code: 'EENVELOPE' })).toBe('550');
  });

  it('falls back to the error code', () => {
    expect(failureCode({ code: 'ECONNECTION' })).toBe('ECONNECTION');
  });

  it('keeps nothing that is not a code', () => {
    expect(failureCode(new Error('to anna@example.se'))).toBeNull();
    expect(failureCode({ code: 'rejected anna@example.se' })).toBeNull();
    expect(failureCode('down')).toBeNull();
  });
});

describe('withDeliveryReporting', () => {
  beforeEach(() => {
    logger.error.mockClear();
    logger.warn.mockClear();
    vi.mocked(Sentry.captureException).mockClear();
  });

  it('passes a successful send through untouched', async () => {
    const sendEmail = vi.fn().mockResolvedValue({ id: 'sent' });
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(sendEmail))
    );

    const adapter = factory({ payload });
    await expect(adapter.sendEmail(message)).resolves.toEqual({ id: 'sent' });
    expect(logger.error).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('logs, reports to Sentry, and rethrows on a failed send', async () => {
    const err = new Error('Bad Request');
    const sendEmail = vi.fn().mockRejectedValue(err);
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(sendEmail))
    );

    const adapter = factory({ payload });
    await expect(adapter.sendEmail(message)).rejects.toBe(err);

    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err }));
    expect(Sentry.captureException).toHaveBeenCalledWith(
      err,
      expect.objectContaining({ tags: { emailTransport: 'fake' } })
    );
  });

  it('redacts recipients and subject, keeping the domain', async () => {
    const err = new Error('Bad Request');
    const sendEmail = vi.fn().mockRejectedValue(err);
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(sendEmail))
    );

    const adapter = factory({ payload });
    await expect(
      adapter.sendEmail({
        to: 'anna.berg@example.se',
        // A form's notification subject is a template, so the visitor's own
        // address routinely ends up in it
        subject: 'New message from visitor@gmail.com'
      })
    ).rejects.toBe(err);

    const [[logged]] = logger.error.mock.calls;
    expect(logged.msg).toContain('***@example.se');
    expect(logged.msg).toContain('***@gmail.com');
    expect(logged.msg).not.toContain('anna.berg');
    expect(logged.msg).not.toContain('visitor@');

    const [, context] = vi.mocked(Sentry.captureException).mock.calls[0];
    expect(context).toMatchObject({
      extra: {
        to: '***@example.se',
        subject: 'New message from ***@gmail.com',
        recipientCount: 1
      }
    });
  });

  it('counts every recipient of a batch, in either shape', async () => {
    const err = new Error('down');
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockRejectedValue(err)))
    );

    await expect(
      factory({ payload }).sendEmail({
        to: ['one@example.se', { address: 'two@example.se', name: 'Two' }],
        subject: 'Batch'
      })
    ).rejects.toBe(err);

    const [, context] = vi.mocked(Sentry.captureException).mock.calls[0];
    expect(context).toMatchObject({
      extra: { to: '***@example.se, ***@example.se', recipientCount: 2 }
    });
  });

  it('counts recipients in nested lists', async () => {
    const err = new Error('down');
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockRejectedValue(err)))
    );

    await expect(
      factory({ payload }).sendEmail({
        to: [['one@example.se', { address: 'two@example.se' }], 'three@ex.se'],
        subject: 'Nested'
      })
    ).rejects.toBe(err);

    const [, context] = vi.mocked(Sentry.captureException).mock.calls[0];
    expect(context).toMatchObject({ extra: { recipientCount: 3 } });
  });

  it('counts group members and survives a cyclic list', async () => {
    const err = new Error('down');
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockRejectedValue(err)))
    );
    const cyclic: SendEmailOptions['to'][] = ['one@example.se'];
    cyclic.push(cyclic);

    await expect(
      factory({ payload }).sendEmail({
        to: [cyclic, { name: 'Team', group: [{ address: 'two@example.se' }] }],
        subject: 'Groups'
      })
    ).rejects.toBe(err);

    const [, context] = vi.mocked(Sentry.captureException).mock.calls[0];
    expect(context).toMatchObject({
      extra: { to: '***@example.se, ***@example.se', recipientCount: 2 }
    });
  });

  it('preserves the adapter identity fields', async () => {
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn()))
    );
    const adapter = factory({ payload });

    expect(adapter).toMatchObject({
      name: 'fake',
      defaultFromAddress: 'no-reply@codeware.se',
      defaultFromName: 'Codeware'
    });
  });

  it('tells onResult of a success', async () => {
    const onResult = vi.fn();
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockResolvedValue({})), {
        onResult
      })
    );

    await factory({ payload }).sendEmail(message);
    await vi.waitFor(() =>
      expect(onResult).toHaveBeenCalledWith(payload, { ok: true })
    );
  });

  it('tells onResult of a failure with its code only', async () => {
    const onResult = vi.fn();
    const err = Object.assign(
      new Error('535 bad login for cloud@codeware.se'),
      {
        code: 'EAUTH',
        responseCode: 535
      }
    );
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockRejectedValue(err)), {
        onResult
      })
    );

    await expect(factory({ payload }).sendEmail(message)).rejects.toBe(err);
    await vi.waitFor(() =>
      expect(onResult).toHaveBeenCalledWith(payload, { ok: false, code: '535' })
    );
  });

  it('keeps the send when onResult fails', async () => {
    const onResult = vi.fn().mockRejectedValue(new Error('db down'));
    const factory = await Promise.resolve(
      withDeliveryReporting(fakeAdapter(vi.fn().mockResolvedValue({ id: 1 })), {
        onResult
      })
    );

    await expect(factory({ payload }).sendEmail(message)).resolves.toEqual({
      id: 1
    });
    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalled());
  });

  it('wraps an adapter that resolves asynchronously', async () => {
    const err = new Error('down');
    const sendEmail = vi.fn().mockRejectedValue(err);
    const asyncAdapter = Promise.resolve(fakeAdapter(sendEmail));

    const factory = await Promise.resolve(withDeliveryReporting(asyncAdapter));
    const adapter = factory({ payload });

    await expect(adapter.sendEmail(message)).rejects.toBe(err);
    expect(Sentry.captureException).toHaveBeenCalled();
  });
});
