import type { AuthStrategy, Payload } from 'payload';

import {
  expiredTrustCookie,
  hasCookieWithPrefix,
  readCookie,
  trustCookieName,
  trustCookiePrefix
} from './trust-cookie';
import { readTrustState } from './trust-state';
import { secretHash, verifyTrustToken } from './trust-token';

const PASSWORD_SESSION_STRATEGY = 'local-jwt';

/**
 * Why a cookie no longer vouches for its user. `bad token` covers a bad
 * signature, an expired token and a changed Payload secret alike.
 */
type DropReason =
  'bad token' | 'other user' | 'no secret' | 'secret changed' | 'epoch changed';

/**
 * One line per refused cookie, with the user id and never the token or the
 * secret. It says refused, not expired: Payload keeps only the last
 * strategy's response headers, and `local-jwt` runs after this one, so the
 * expiring `Set-Cookie` may never reach the browser.
 */
const logDrop = (
  payload: Payload,
  reason: DropReason,
  userId: number | string
) =>
  payload.logger.info(
    `[totpTrust] Trust cookie of user ${userId} refused: ${reason}${
      reason === 'bad token'
        ? ' (bad signature, expired, or the Payload secret changed)'
        : ''
    }`
  );

/**
 * A password session on a trusted device counts as verified. Needs a
 * password session, that user's own trust cookie, and a token in it that
 * still matches the user's secret and trust epoch. Each user has a cookie of
 * their own, so another user's login in the same browser leaves it alone.
 */
export const totpTrustStrategy: AuthStrategy = {
  name: 'totp-trust',
  authenticate: async (args) => {
    const { headers, payload } = args;
    try {
      // No trust cookie of anyone: no need to look up the password session
      if (
        !hasCookieWithPrefix(
          headers,
          trustCookiePrefix(payload.config.cookiePrefix)
        )
      ) {
        return { user: null };
      }

      const passwordSession = payload.authStrategies.find(
        (strategy) => strategy.name === PASSWORD_SESSION_STRATEGY
      );
      const { user } = (await passwordSession?.authenticate(args)) ?? {};
      if (!user || user.collection !== 'users') {
        return { user: null };
      }
      const token = readCookie(
        headers,
        trustCookieName(payload.config.cookiePrefix, user.id)
      );
      if (!token) {
        return { user: null };
      }

      // A cookie that can no longer vouch for its user is expired on the way out
      const stale = (reason: DropReason) => {
        const responseHeaders = new Headers({
          'Set-Cookie': expiredTrustCookie({
            payload,
            collectionAuth: payload.collections['users'].config.auth,
            userId: user.id
          })
        });
        logDrop(payload, reason, user.id);
        return { user: null, responseHeaders };
      };
      const claims = await verifyTrustToken(token, payload.secret);
      if (!claims) {
        return stale('bad token');
      }
      // The cookie name already picks the user; the token must agree
      if (String(user.id) !== String(claims.userId)) {
        return stale('other user');
      }

      // A failed read says nothing about the token, so the cookie stays
      let state: Awaited<ReturnType<typeof readTrustState>>;
      try {
        state = await readTrustState(payload, user.id);
      } catch (error) {
        payload.logger.warn(
          { err: error },
          `[totpTrust] Could not read the trust state of user ${user.id}, cookie kept`
        );
        return { user: null };
      }
      if (!state) {
        return stale('no secret');
      }
      if (secretHash(state.totpSecret) !== claims.secretHash) {
        return stale('secret changed');
      }
      if (state.trustEpoch !== claims.trustEpoch) {
        return stale('epoch changed');
      }
      return { user: { ...user, _strategy: 'totp' } };
    } catch {
      return { user: null };
    }
  }
};
