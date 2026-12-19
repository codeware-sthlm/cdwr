import type { AuthStrategy, Payload } from 'payload';

import {
  expiredTrustCookie,
  readCookie,
  trustCookieName
} from './trust-cookie';
import { readTrustState } from './trust-state';
import { secretHash, verifyTrustToken } from './trust-token';

const PASSWORD_SESSION_STRATEGY = 'local-jwt';

/**
 * Why a cookie no longer vouches for its user. `bad token` covers a bad
 * signature, an expired token and a changed Payload secret alike.
 */
type DropReason =
  'bad token' | 'no secret' | 'secret changed' | 'epoch changed';

/**
 * One line per refused cookie, with the user id and never the token or the
 * secret. It says refused, not expired: Payload keeps only the last
 * strategy's response headers, and `local-jwt` runs after this one, so the
 * expiring `Set-Cookie` may never reach the browser.
 */
const logDrop = (
  payload: Payload,
  reason: DropReason,
  userId: number | string | null
) =>
  payload.logger.info(
    `[totpTrust] Trust cookie of user ${userId ?? 'unknown'} refused: ${reason}${
      reason === 'bad token'
        ? ' (bad signature, expired, or the Payload secret changed)'
        : ''
    }`
  );

/**
 * A password session on a trusted device counts as verified. Needs the
 * trust cookie, a password session for the same user, and a token that
 * still matches the user's secret and trust epoch.
 */
export const totpTrustStrategy: AuthStrategy = {
  name: 'totp-trust',
  authenticate: async (args) => {
    const { headers, payload } = args;
    try {
      const cookieName = trustCookieName(payload.config.cookiePrefix);
      const token = readCookie(headers, cookieName);
      // A cookie that can no longer vouch for anyone is expired on the way out
      const stale = (reason: DropReason, userId: number | string | null) => {
        const responseHeaders = new Headers({
          'Set-Cookie': expiredTrustCookie({
            payload,
            collectionAuth: payload.collections['users'].config.auth
          })
        });
        logDrop(payload, reason, userId);
        return { user: null, responseHeaders };
      };
      if (!token) {
        return { user: null };
      }
      const claims = await verifyTrustToken(token, payload.secret);
      if (!claims) {
        return stale('bad token', null);
      }

      const passwordSession = payload.authStrategies.find(
        (strategy) => strategy.name === PASSWORD_SESSION_STRATEGY
      );
      const { user } = (await passwordSession?.authenticate(args)) ?? {};
      if (!user) {
        return { user: null };
      }
      // The token vouches only for its own user, so another session ignores it
      // and keeps it for the owner, e.g. a demo login in the same browser
      if (
        user.collection !== 'users' ||
        String(user.id) !== String(claims.userId)
      ) {
        payload.logger.info(
          `[totpTrust] Trust cookie of user ${claims.userId} ignored: other user (${user.collection} ${user.id}), cookie kept`
        );
        return { user: null };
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
        return stale('no secret', user.id);
      }
      if (secretHash(state.totpSecret) !== claims.secretHash) {
        return stale('secret changed', user.id);
      }
      if (state.trustEpoch !== claims.trustEpoch) {
        return stale('epoch changed', user.id);
      }
      return { user: { ...user, _strategy: 'totp' } };
    } catch {
      return { user: null };
    }
  }
};
