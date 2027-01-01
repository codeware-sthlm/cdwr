import { vi } from 'vitest';

import { docsSignInState } from './docs-sign-in';

vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));

const TENANT = 7;

const member = (extra: Record<string, unknown> = {}) =>
  ({
    id: 1,
    email: 'm@local.dev',
    collection: 'users',
    role: 'user',
    tenants: [{ tenant: TENANT, role: 'viewer' }],
    ...extra
  }) as never;

describe('docsSignInState', () => {
  it('keeps the 404 when the tenant has no members docs', () => {
    expect(docsSignInState(null, TENANT, false)).toBeNull();
    expect(
      docsSignInState(
        member({ hasTotp: true, _strategy: 'local-jwt' }),
        TENANT,
        false
      )
    ).toBeNull();
  });

  it('asks a visitor without a session to sign in', () => {
    expect(docsSignInState(null, TENANT, true)).toBe('signed-out');
  });

  it('asks a member of another workspace to sign in', () => {
    expect(
      docsSignInState(
        member({ tenants: [{ tenant: 8, role: 'viewer' }] }),
        TENANT,
        true
      )
    ).toBe('signed-out');
  });

  it('asks a tenant session to sign in', () => {
    expect(
      docsSignInState(
        { id: TENANT, collection: 'tenants' } as never,
        TENANT,
        true
      )
    ).toBe('signed-out');
  });

  it('asks a member who owes the code for it', () => {
    expect(
      docsSignInState(
        member({ hasTotp: true, _strategy: 'local-jwt' }),
        TENANT,
        true
      )
    ).toBe('code');
  });

  it('keeps the 404 for a member who is fully signed in', () => {
    expect(
      docsSignInState(
        member({ hasTotp: true, _strategy: 'totp' }),
        TENANT,
        true
      )
    ).toBeNull();
  });

  it('sends an admin who has yet to set up a code to the password form', () => {
    expect(
      docsSignInState(
        member({
          email: 'admin@example.com',
          tenants: [{ tenant: TENANT, role: 'admin' }],
          _strategy: 'local-jwt'
        }),
        TENANT,
        true
      )
    ).toBe('signed-out');
  });
});
