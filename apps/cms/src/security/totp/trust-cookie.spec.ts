// @vitest-environment node
import { cookies } from 'next/headers';
import { vi } from 'vitest';

import {
  expiredTrustCookie,
  hasCookieWithPrefix,
  readCookie,
  setTrustCookie,
  trustCookieName,
  trustCookiePrefix
} from './trust-cookie';
import { TRUST_TTL_SECONDS } from './trust-token';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));

describe('trust cookie', () => {
  it('is named after the cookie prefix and the user', () => {
    expect(trustCookieName(undefined, 4)).toBe('payload-totp-trust-4');
    expect(trustCookieName('cdwr', '7')).toBe('cdwr-totp-trust-7');
    expect(trustCookiePrefix('cdwr')).toBe('cdwr-totp-trust-');
  });

  it('finds a cookie by the start of its name', () => {
    const headers = new Headers({ cookie: 'a=1; cdwr-totp-trust-4=x' });
    expect(hasCookieWithPrefix(headers, 'cdwr-totp-trust-')).toBe(true);
    expect(hasCookieWithPrefix(headers, 'payload-totp-trust-')).toBe(false);
    // The cookie of the old single-cookie name no longer counts
    expect(
      hasCookieWithPrefix(
        new Headers({ cookie: 'cdwr-totp-trust=x' }),
        'cdwr-totp-trust-'
      )
    ).toBe(false);
    expect(hasCookieWithPrefix(new Headers(), 'cdwr-totp-trust-')).toBe(false);
  });

  it('reads one cookie from the header', () => {
    const headers = new Headers({ cookie: 'a=1; b=two%20words; c=3' });
    expect(readCookie(headers, 'b')).toBe('two words');
    expect(readCookie(headers, 'x')).toBeUndefined();
    expect(readCookie(new Headers(), 'a')).toBeUndefined();
  });

  it('reads the last cookie of a name', () => {
    const headers = new Headers({ cookie: 'a=first; b=2; a=last' });
    expect(readCookie(headers, 'a')).toBe('last');
  });

  it('expires the cookie with the flags it is set with', () => {
    const header = expiredTrustCookie({
      payload: { config: { cookiePrefix: 'cdwr' } } as never,
      collectionAuth: {
        cookies: { domain: 'cdwr.io', secure: true, sameSite: 'Lax' }
      },
      userId: 4
    });
    expect(header).toBe(
      'cdwr-totp-trust-4=; Path=/; Domain=cdwr.io; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Lax'
    );
  });

  it('sets a 30-day http-only cookie with the collection flags', async () => {
    const set = vi.fn();
    vi.mocked(cookies).mockResolvedValue({ set } as never);

    const before = Date.now();
    await setTrustCookie({
      payload: { config: { cookiePrefix: 'cdwr' } } as never,
      collectionAuth: {
        cookies: { domain: 'cdwr.io', secure: true, sameSite: 'Lax' }
      },
      userId: 4,
      token: 'tok'
    });

    const [name, value, options] = set.mock.calls[0];
    expect([name, value]).toEqual(['cdwr-totp-trust-4', 'tok']);
    expect(options).toMatchObject({
      domain: 'cdwr.io',
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: true
    });
    expect(options.expires.getTime() - before).toBeGreaterThanOrEqual(
      TRUST_TTL_SECONDS * 1000 - 1000
    );
  });
});
