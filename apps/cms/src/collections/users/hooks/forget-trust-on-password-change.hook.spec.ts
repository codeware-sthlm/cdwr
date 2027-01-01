// @vitest-environment node
import { nextTrustEpoch } from '@codeware/app-cms/data-access';
import type { User } from '@codeware/shared/util/payload-types';
import type { CollectionBeforeChangeHook } from 'payload';
import { vi } from 'vitest';

import { forgetTrustOnPasswordChangeHook } from './forget-trust-on-password-change.hook';

// The draw itself is covered in data-access; the barrel is ESM-heavy
vi.mock('@codeware/app-cms/data-access', () => ({
  nextTrustEpoch: vi.fn()
}));

type HookArgs = Parameters<CollectionBeforeChangeHook<User>>[0];

const draw = vi.mocked(nextTrustEpoch);

const run = (
  operation: 'create' | 'update',
  data: Record<string, unknown>,
  trustEpoch: number | null = 4
) =>
  forgetTrustOnPasswordChangeHook({
    data,
    operation,
    originalDoc: operation === 'update' ? { id: 10, trustEpoch } : undefined,
    req: {}
  } as unknown as HookArgs) as Record<string, unknown>;

describe('forgetTrustOnPasswordChangeHook', () => {
  beforeEach(() => draw.mockReset().mockReturnValue(77));

  it.each([4, 0, null])(
    'gives an update with a new password a fresh epoch drawn from %s',
    (from) => {
      expect(run('update', { password: 'a new password' }, from)).toEqual({
        password: 'a new password',
        trustEpoch: 77
      });
      expect(draw).toHaveBeenCalledWith(from);
    }
  );

  // The admin's account form drops `password` unless Change password is open,
  // and Payload's update adds nothing to `data` before this hook
  it.each([
    ['without a password', { name: 'Ada' }],
    [
      'that is an ordinary profile save',
      {
        name: 'Ada',
        email: 'ada@example.com',
        description: 'Editor',
        role: 'user',
        tenants: [{ tenant: 1, role: 'admin' }],
        hasTotp: true
      }
    ],
    ['with an empty password', { password: '' }]
  ])('leaves an update %s alone', (_, data) => {
    expect(run('update', data)).toEqual(data);
    expect(draw).not.toHaveBeenCalled();
  });

  it('leaves a create alone', () => {
    expect(run('create', { password: 'a new password' })).toEqual({
      password: 'a new password'
    });
    expect(draw).not.toHaveBeenCalled();
  });

  it('leaves the forget itself alone, so it cannot loop', () => {
    expect(run('update', { trustEpoch: 99 })).toEqual({ trustEpoch: 99 });
    expect(draw).not.toHaveBeenCalled();
  });
});
