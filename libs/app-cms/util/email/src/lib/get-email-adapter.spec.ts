import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getEmailAdapter } from './get-email-adapter';

const createTransport = vi.fn().mockReturnValue({ transport: true });
const nodemailerAdapter = vi.fn().mockReturnValue(() => ({}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: (...args: Array<unknown>) => createTransport(...args)
  }
}));
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: (...args: Array<unknown>) => nodemailerAdapter(...args)
}));

/** Minimal env, only what the adapter reads */
const env = (smtp: Record<string, unknown>) =>
  ({
    DEPLOY_ENV: 'preview',
    NX_RUN_TARGET: '',
    APP_NAME: 'Codeware',
    EMAIL: { smtp }
  }) as unknown as Parameters<typeof getEmailAdapter>[0];

/** The options handed to `nodemailer.createTransport` */
const transportOptions = () => createTransport.mock.calls[0][0];
/** The options handed to `nodemailerAdapter` */
const adapterOptions = () => nodemailerAdapter.mock.calls[0][0];

describe('getEmailAdapter — SMTP transport', () => {
  beforeEach(() => {
    createTransport.mockClear();
    nodemailerAdapter.mockClear();
  });

  it('drops TLS for a local catcher, which usually offers none', () => {
    getEmailAdapter(env({ host: 'localhost', port: 1025 }));

    expect(transportOptions()).toMatchObject({
      host: 'localhost',
      port: 1025,
      secure: false,
      ignoreTLS: true
    });
    expect(transportOptions()).not.toHaveProperty('auth');
  });

  it('authenticates a real relay and lets it negotiate STARTTLS', () => {
    getEmailAdapter(
      env({ host: 'sandbox.smtp.mailtrap.io', port: 587, user: 'u', pass: 'p' })
    );

    expect(transportOptions()).toMatchObject({
      host: 'sandbox.smtp.mailtrap.io',
      secure: false,
      auth: { user: 'u', pass: 'p' }
    });
    // Forcing plaintext to a remote relay is what this must never do
    expect(transportOptions()).not.toHaveProperty('ignoreTLS');
  });

  it('requires STARTTLS before sending credentials to a real relay', () => {
    getEmailAdapter(
      env({ host: 'smtp-relay.brevo.com', port: 587, user: 'u', pass: 'p' })
    );

    expect(transportOptions()).toMatchObject({
      secure: false,
      requireTLS: true,
      auth: { user: 'u', pass: 'p' }
    });
  });

  it('requires no TLS from a catcher, even with credentials', () => {
    getEmailAdapter(
      env({ host: 'localhost', port: 1025, user: 'u', pass: 'p' })
    );

    expect(transportOptions()).not.toHaveProperty('requireTLS');
  });

  it('still negotiates STARTTLS for an unauthenticated remote relay', () => {
    getEmailAdapter(env({ host: 'relay.example.com', port: 587 }));

    expect(transportOptions()).not.toHaveProperty('ignoreTLS');
    expect(transportOptions()).not.toHaveProperty('auth');
  });

  it('uses implicit TLS on 465, the SMTPS port', () => {
    getEmailAdapter(
      env({ host: 'smtp.example.com', port: 465, user: 'u', pass: 'p' })
    );

    // Hard-coding `secure: false` would silently break every SMTPS relay
    expect(transportOptions()).toMatchObject({ port: 465, secure: true });
  });

  it('starts plain on every other port, upgrading via STARTTLS', () => {
    getEmailAdapter(
      env({ host: 'smtp.example.com', port: 2525, user: 'u', pass: 'p' })
    );

    expect(transportOptions()).toMatchObject({ port: 2525, secure: false });
    expect(transportOptions()).not.toHaveProperty('ignoreTLS');
  });

  it('treats a half-configured credential pair as no credentials', () => {
    getEmailAdapter(env({ host: 'relay.example.com', port: 587, user: 'u' }));

    // Authenticating with half a pair would fail in a far more confusing way
    expect(transportOptions()).not.toHaveProperty('auth');
  });

  it('verifies the connection for a relay, but not for a catcher', () => {
    getEmailAdapter(
      env({ host: 'relay.example.com', port: 587, user: 'u', pass: 'p' })
    );
    expect(adapterOptions()).toMatchObject({ skipVerify: false });

    createTransport.mockClear();
    nodemailerAdapter.mockClear();

    getEmailAdapter(env({ host: 'localhost', port: 1025 }));
    expect(adapterOptions()).toMatchObject({ skipVerify: true });
  });
});

describe('getEmailAdapter — showcase sink', () => {
  const sendEmail = vi.fn().mockResolvedValue({});
  const payload = { logger: { error: vi.fn() } } as never;
  const catcher = env({ host: 'localhost', port: 1025 });

  beforeEach(() => {
    createTransport.mockClear();
    nodemailerAdapter.mockClear();
    sendEmail.mockClear();
    nodemailerAdapter.mockReturnValueOnce(() => ({ name: 'fake', sendEmail }));
  });

  it('sends to the sink while it is a showcase', async () => {
    const factory = await getEmailAdapter(catcher, {
      isShowcase: async () => true,
      showcaseSink: async () => 'sink@cdwr.io'
    });

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'sink@cdwr.io' });
  });

  it('sends to the default sink when none is given', async () => {
    const factory = await getEmailAdapter(catcher, {
      isShowcase: async () => true
    });

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      to: 'showcase@codeware.se'
    });
  });

  it('sends to the default sink when the sink rejects', async () => {
    const factory = await getEmailAdapter(catcher, {
      isShowcase: async () => true,
      showcaseSink: () => Promise.reject(new Error('db down'))
    });

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      to: 'showcase@codeware.se'
    });
  });

  it('leaves the message alone when it is not a showcase', async () => {
    const factory = await getEmailAdapter(catcher, {
      isShowcase: async () => false,
      showcaseSink: async () => 'sink@cdwr.io'
    });

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'a@b.se' });
  });

  it('leaves the message alone without the option', async () => {
    const factory = await getEmailAdapter(catcher);

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'a@b.se' });
  });
});

describe('getEmailAdapter — platform sender', () => {
  const sendEmail = vi.fn().mockResolvedValue({});
  const payload = { logger: { error: vi.fn() } } as never;
  const catcher = env({ host: 'localhost', port: 1025 });

  beforeEach(() => {
    nodemailerAdapter.mockClear();
    sendEmail.mockClear();
    nodemailerAdapter.mockReturnValueOnce(() => ({ name: 'fake', sendEmail }));
  });

  it('hands the static fallbacks to the nodemailer adapter', () => {
    getEmailAdapter(catcher);

    expect(adapterOptions()).toMatchObject({
      defaultFromAddress: 'no-reply@localhost',
      defaultFromName: 'Codeware'
    });
  });

  it('gives a message without from the platform sender', async () => {
    const factory = await getEmailAdapter(catcher, {
      platformSender: async () => ({ address: 'hi@cdwr.io', name: 'Cdwr' })
    });

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      from: '"Cdwr" <hi@cdwr.io>'
    });
  });

  it('falls back to the app name and default address without the option', async () => {
    const factory = await getEmailAdapter(catcher);

    await factory?.({ payload }).sendEmail({ to: 'a@b.se', subject: 'Hi' });

    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      from: '"Codeware" <no-reply@localhost>'
    });
  });
});
