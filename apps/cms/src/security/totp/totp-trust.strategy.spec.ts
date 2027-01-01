// @vitest-environment node
import type { AuthStrategyFunctionArgs } from 'payload';
import { type Mock, vi } from 'vitest';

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

const tokenFor = (userId: number, signedWith = secret) =>
  signTrustToken(
    { userId, secretHash: secretHash(totpSecret), trustEpoch: 0 },
    signedWith
  );

const setup = async ({
  claimsOverride = {},
  stored = { totpSecret, trustEpoch: 0 },
  sessionUser = passwordUser as Record<string, unknown> | null,
  withCookie = true,
  cookie,
  findByID = vi.fn().mockResolvedValue(stored)
}: {
  claimsOverride?: Partial<{
    userId: number;
    secretHash: string;
    trustEpoch: number;
  }>;
  stored?: { totpSecret: string | null; trustEpoch: number | null } | null;
  sessionUser?: Record<string, unknown> | null;
  withCookie?: boolean;
  /** The whole `Cookie` header, in place of user 5's trust cookie */
  cookie?: string;
  findByID?: Mock;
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
  const authenticate = vi.fn().mockResolvedValue({ user: sessionUser });
  const payload = {
    secret,
    config: { cookiePrefix: 'payload' },
    collections: { users: { config: { auth: { cookies: { secure: true } } } } },
    authStrategies: [{ name: 'local-jwt', authenticate }],
    findByID,
    logger: { info: vi.fn(), warn: vi.fn() }
  };
  const headers = new Headers(
    cookie !== undefined
      ? { cookie }
      : withCookie
        ? { cookie: `a=b; payload-totp-trust-5=${token}` }
        : {}
  );
  const args = { headers, payload } as unknown as AuthStrategyFunctionArgs;
  return {
    result: await totpTrustStrategy.authenticate(args),
    authenticate,
    findByID,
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
    ],
    [
      'a token of another user under this name',
      'other user',
      { claimsOverride: { userId: 4 } }
    ]
  ])(
    'refuses %s, expires the trust cookie and logs %s',
    async (_name, reason, options) => {
      const { result, logger } = await setup(options);
      expect(result.user).toBeNull();
      expect(result.responseHeaders?.get('set-cookie')).toMatch(
        /^payload-totp-trust-5=; Path=\/; .*Max-Age=0/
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
    'leaves the trust cookie of user 5 alone for %s',
    async (_name, sessionUser) => {
      const { result, logger, findByID } = await setup({ sessionUser });
      expect(result).toEqual({ user: null });
      expect(logger.info).not.toHaveBeenCalled();
      expect(findByID).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['user 4', 4],
    ['user 1', 1]
  ])('verifies %s when two users trust the same browser', async (_name, id) => {
    const { result, logger } = await setup({
      sessionUser: { ...passwordUser, id },
      cookie: `payload-totp-trust-4=${await tokenFor(4)}; payload-totp-trust-1=${await tokenFor(1)}`
    });
    expect(result.user).toMatchObject({ id, _strategy: 'totp' });
    expect(logger.info).not.toHaveBeenCalled();
  });

  it.each([
    ['a refused cookie', { stored: { totpSecret, trustEpoch: 1 } }],
    ['a token of another user', { claimsOverride: { userId: 4 } }],
    [
      'a failed read',
      { findByID: vi.fn().mockRejectedValue(new Error('pool timeout')) }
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
      findByID: vi.fn().mockRejectedValue(new Error('pool timeout'))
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
    ['signed with another secret', () => tokenFor(5, 'old-payload-secret')]
  ])('expires a cookie that is %s and logs bad token', async (_name, token) => {
    const { result, logger } = await setup({
      cookie: `payload-totp-trust-5=${await token()}`
    });
    expect(result.responseHeaders?.get('set-cookie')).toMatch(
      /^payload-totp-trust-5=; .*Max-Age=0/
    );
    expect(logger.info).toHaveBeenCalledWith(
      '[totpTrust] Trust cookie of user 5 refused: bad token (bad signature, expired, or the Payload secret changed)'
    );
  });

  it('accepts an epoch 0 token when the stored epoch is null', async () => {
    const { result } = await setup({
      stored: { totpSecret, trustEpoch: null }
    });
    expect(result.user).toMatchObject({ id: 5, _strategy: 'totp' });
  });

  it.each([
    ['without a trust cookie', { withCookie: false }],
    [
      'with only the old single-user cookie',
      { cookie: 'payload-totp-trust=anything' }
    ]
  ])('refuses %s, before asking for a session', async (_name, options) => {
    const { result, authenticate } = await setup(options);
    expect(result).toEqual({ user: null });
    expect(authenticate).not.toHaveBeenCalled();
  });
});
