// @vitest-environment node
import { canManageOtherUser } from '@codeware/app-cms/util/access';
import type {
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook
} from 'payload';
import { vi } from 'vitest';

import { adminAccessToAllDocTenants } from '../access/admin-access-to-all-doc-tenants';

import {
  guardUserManagementDeleteHook,
  guardUserManagementHook
} from './guard-user-management.hook';

vi.mock('payload', () => ({
  Forbidden: class extends Error {
    constructor() {
      super('forbidden');
    }
  }
}));
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('@codeware/app-cms/util/access', () => ({
  canManageOtherUser: vi.fn()
}));

type ChangeArgs = Parameters<CollectionBeforeChangeHook>[0];
type DeleteArgs = Parameters<CollectionBeforeDeleteHook>[0];
type AccessArgs = Parameters<ReturnType<typeof adminAccessToAllDocTenants>>[0];

const manages = vi.mocked(canManageOtherUser);

const member = {
  id: 1,
  collection: 'users',
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
};
const admin = {
  id: 2,
  collection: 'users',
  role: 'user',
  tenants: [{ tenant: 7, role: 'admin' }]
};
const system = { id: 3, collection: 'users', role: 'system-user', tenants: [] };
const target = { id: 10, role: 'user', tenants: [{ tenant: 7, role: 'user' }] };

const findByID = vi.fn(async () => target);

beforeEach(() => {
  manages.mockReset();
  findByID.mockClear();
});

describe('adminAccessToAllDocTenants', () => {
  const access = (
    selfRule: 'allowSelf' | 'denySelf',
    user: unknown,
    id?: number
  ) =>
    adminAccessToAllDocTenants(selfRule)({
      id,
      req: { user, payload: { findByID } }
    } as unknown as AccessArgs);

  it('lets a system user do anything', async () => {
    await expect(access('denySelf', system, 10)).resolves.toBe(true);
  });

  it('follows the self rule on the own account', async () => {
    await expect(access('allowSelf', member, 1)).resolves.toBe(true);
    await expect(access('denySelf', member, 1)).resolves.toBe(false);
  });

  it('judges another user whole by the stored document', async () => {
    manages.mockReturnValue(false);

    await expect(access('allowSelf', member, 10)).resolves.toBe(false);
    expect(manages).toHaveBeenCalledWith(member, target);

    manages.mockReturnValue(true);
    await expect(access('allowSelf', admin, 10)).resolves.toBe(true);
  });

  it('narrows a member without an id to their own account', async () => {
    await expect(access('allowSelf', member)).resolves.toEqual({
      id: { equals: 1 }
    });
    await expect(access('denySelf', member)).resolves.toBe(false);
  });

  it('narrows an admin without an id to users of their workspaces', async () => {
    const others = {
      and: [
        { role: { equals: 'user' } },
        { 'tenants.tenant': { in: [7] } },
        { id: { not_equals: 2 } }
      ]
    };
    await expect(access('allowSelf', admin)).resolves.toEqual({
      or: [{ id: { equals: 2 } }, others]
    });
    await expect(access('denySelf', admin)).resolves.toEqual(others);
  });

  it('refuses a reader', async () => {
    const reader = { ...member, tenants: [{ tenant: 7, role: 'reader' }] };
    await expect(access('allowSelf', reader, 1)).resolves.toBe(false);
  });
});

describe('guardUserManagementHook', () => {
  const change = (
    user: unknown,
    originalDoc: unknown,
    context: Record<string, unknown> = {}
  ) =>
    guardUserManagementHook({
      context,
      data: { description: 'x' },
      operation: 'update',
      originalDoc,
      req: { user }
    } as unknown as ChangeArgs);

  it('refuses a user another user may not manage', () => {
    manages.mockReturnValue(false);
    expect(() => change(member, target)).toThrow('forbidden');
  });

  it('lets a user change themselves', () => {
    expect(change(member, member)).toEqual({ description: 'x' });
    expect(manages).not.toHaveBeenCalled();
  });

  it.each([
    ['a system user', system, {}],
    ['the platform', null, {}],
    ['a seed', member, { seedAction: true }],
    ['the demo renewal', member, { showcaseDemo: true }]
  ])('lets %s through', (_, user, context) => {
    expect(change(user, target, context)).toEqual({ description: 'x' });
  });

  it('lets an admin of every workspace through', () => {
    manages.mockReturnValue(true);
    expect(change(admin, target)).toEqual({ description: 'x' });
  });
});

describe('guardUserManagementDeleteHook', () => {
  const remove = (user: unknown, context: Record<string, unknown> = {}) =>
    guardUserManagementDeleteHook({
      context,
      id: 10,
      req: { user, payload: { findByID } }
    } as unknown as DeleteArgs);

  it('refuses a user another user may not manage', async () => {
    manages.mockReturnValue(false);
    await expect(remove(admin)).rejects.toThrow('forbidden');
  });

  it('refuses deleting oneself', async () => {
    findByID.mockResolvedValueOnce({ ...target, id: 2 });
    manages.mockReturnValue(true);
    await expect(remove(admin)).rejects.toThrow('forbidden');
  });

  it('lets an admin of every workspace delete', async () => {
    manages.mockReturnValue(true);
    await expect(remove(admin)).resolves.toBeUndefined();
  });

  it('lets the idle cleanup delete', async () => {
    await expect(remove(null, { idleCleanup: true })).resolves.toBeUndefined();
    expect(findByID).not.toHaveBeenCalled();
  });
});
