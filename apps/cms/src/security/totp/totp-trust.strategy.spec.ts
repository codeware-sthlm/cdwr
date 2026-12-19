/**
 * @jest-environment node
 */
import type { AuthStrategyFunctionArgs } from 'payload';

import { totpTrustStrategy } from './totp-trust.strategy';
import { secretHash, signTrustToken } from './trust-token';

const secret = 'payload-secret';
const totpSecret = 'BASE32SECRET';

const passwordUser = {
  id: 5,
  collection: 'users',
  hasTotp: true,
  _strategy: 'local-jwt'
};

const setup = async ({
  claimsOverride = {},
  stored = { totpSecret, trustEpoch: 0 },
  sessionUser = passwordUser as Record<string, unknown> | null,
  withCookie = true,
  findByID = jest.fn().mockResolvedValue(stored)
}: {
  claimsOverride?: Partial<{
    userId: number;
    secretHash: string;
    trustEpoch: number;
  }>;
  stored?: { totpSecret: string | null; trustEpoch: number | null } | null;
  sessionUser?: Record<string, unknown> | null;
  withCookie?: boolean;
  findByID?: jest.Mock;
} = {}) => {
  const token = await signTrustToken(
    {
      userId: 5,
      secretHash: secretHash(totpSecret),
      trustEpoch: 0,
      ...claimsOverride
    },
    secret
  );
  const authenticate = jest.fn().mockResolvedValue({ user: sessionUser });
  const payload = {
    secret,
    config: { cookiePrefix: 'payload' },
    collections: { users: { config: { auth: { cookies: { secure: true } } } } },
    authStrategies: [{ name: 'local-jwt', authenticate }],
    findByID,
    logger: { info: jest.fn(), warn: jest.fn() }
  };
  const headers = new Headers(
    withCookie ? { cookie: `a=b; payload-totp-trust=${token}` } : {}
  );
  const args = { headers, payload } as unknown as AuthStrategyFunctionArgs;
  return {
    result: await totpTrustStrategy.authenticate(args),
    authenticate,
    logger: payload.logger,
    token
  };
};

describe('totpTrustStrategy', () => {
  it('verifies the same user with a matching secret and epoch', async () => {
    const { result } = await setup();
    expect(result.user).toMatchObject({ id: 5, _strategy: 'totp' });
  });

  it.each([
    [
      'a changed secret',
      'secret changed',
      { stored: { totpSecret: 'OTHER', trustEpoch: 0 } }
    ],
    [
      'a removed secret',
      'no secret',
      { stored: { totpSecret: null, trustEpoch: 0 } }
    ],
    ['a user that is gone', 'no secret', { stored: null }],
    [
      'a bumped epoch',
      'epoch changed',
      { stored: { totpSecret, trustEpoch: 1 } }
    ]
  ])(
    'refuses %s, expires the trust cookie and logs %s',
    async (_name, reason, options) => {
      const { result, logger } = await setup(options);
      expect(result.user).toBeNull();
      expect(result.responseHeaders?.get('set-cookie')).toMatch(
        /^payload-totp-trust=; Path=\/; .*Max-Age=0/
      );
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        `[totpTrust] Trust cookie of user 5 refused: ${reason}`
      );
    }
  );

  it.each([
    ['another user', { ...passwordUser, id: 6 }],
    ['a user of another collection', { ...passwordUser, collection: 'tenants' }]
  ])(
    'refuses %s but keeps the trust cookie for its owner',
    async (_name, sessionUser) => {
      const { result, logger } = await setup({ sessionUser });
      expect(result).toEqual({ user: null });
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info.mock.calls[0][0]).toMatch(
        /^\[totpTrust\] Trust cookie of user 5 ignored: other user .*cookie kept$/
      );
    }
  );

  it.each([
    ['a refused cookie', { stored: { totpSecret, trustEpoch: 1 } }],
    ['another user', { sessionUser: { ...passwordUser, id: 6 } }],
    [
      'a failed read',
      { findByID: jest.fn().mockRejectedValue(new Error('pool timeout')) }
    ]
  ])('never logs the token or the secret on %s', async (_name, options) => {
    const { logger, token } = await setup(options);
    const logged = JSON.stringify([
      logger.info.mock.calls,
      logger.warn.mock.calls
    ]);
    expect(logged).toContain('[totpTrust]');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(totpSecret);
    expect(logged).not.toContain(secretHash(totpSecret));
  });

  it('keeps the cookie and warns when the trust state cannot be read', async () => {
    const { result, logger } = await setup({
      findByID: jest.fn().mockRejectedValue(new Error('pool timeout'))
    });
    expect(result).toEqual({ user: null });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][1]).toMatch(
      /^\[totpTrust\] .*user 5.*kept/
    );
  });

  it('leaves the cookie alone when there is only no password session', async () => {
    expect((await setup({ sessionUser: null })).result).toEqual({
      user: null
    });
  });

  it.each([
    ['not a valid token', async () => 'garbage'],
    [
      'signed with another secret',
      () =>
        signTrustToken(
          { userId: 5, secretHash: secretHash(totpSecret), trustEpoch: 0 },
          'old-payload-secret'
        )
    ]
  ])('expires a cookie that is %s and logs bad token', async (_name, token) => {
    const logger = { info: jest.fn(), warn: jest.fn() };
    const stale = await totpTrustStrategy.authenticate({
      headers: new Headers({ cookie: `payload-totp-trust=${await token()}` }),
      payload: {
        secret,
        logger,
        config: { cookiePrefix: 'payload' },
        collections: { users: { config: { auth: { cookies: {} } } } }
      }
    } as unknown as AuthStrategyFunctionArgs);
    expect(stale.responseHeaders?.get('set-cookie')).toContain('Max-Age=0');
    expect(logger.info).toHaveBeenCalledWith(
      '[totpTrust] Trust cookie of user unknown refused: bad token (bad signature, expired, or the Payload secret changed)'
    );
  });

  it('accepts an epoch 0 token when the stored epoch is null', async () => {
    const { result } = await setup({
      stored: { totpSecret, trustEpoch: null }
    });
    expect(result.user).toMatchObject({ id: 5, _strategy: 'totp' });
  });

  it('refuses without the trust cookie, before asking for a session', async () => {
    const { result, authenticate } = await setup({ withCookie: false });
    expect(result).toEqual({ user: null });
    expect(authenticate).not.toHaveBeenCalled();
  });
});
