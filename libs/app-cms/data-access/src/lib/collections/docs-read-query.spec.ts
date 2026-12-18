import { publicVisibilityWhere } from '@codeware/shared/util/payload-utils';
import { describe, expect, it } from 'vitest';

import type {
  AuthenticatedPayload,
  PayloadRuntime
} from '../payload-runtime.types';

import { docsReadQuery } from './docs-read-query';

function makeRuntime(
  authenticatedUser: AuthenticatedPayload['authenticatedUser'],
  asVisitor = true
): PayloadRuntime {
  return {
    payload: { authenticatedUser, asVisitor } as AuthenticatedPayload,
    tenantConfig: { tenant: { id: 42 } } as PayloadRuntime['tenantConfig']
  };
}

/** A signed-in member of the tenant (has `role` + `tenants`) */
const member = {
  id: 1,
  role: 'user',
  tenants: [{ tenant: 42 }]
} as unknown as AuthenticatedPayload['authenticatedUser'];

/** The tenant api key identity */
const tenantIdentity = {
  id: 42,
  slug: 'moon'
} as unknown as AuthenticatedPayload['authenticatedUser'];

const published = {
  or: [{ _status: { equals: 'published' } }, { _status: { exists: false } }]
};
const byPath = { path: { equals: 'a/b' } };
const ownTenant = { tenant: { equals: 42 } };

describe('docsReadQuery', () => {
  it('keeps members docs from an anonymous visitor, though access is bypassed', () => {
    const query = docsReadQuery(makeRuntime(null), false, byPath);
    expect(query.overrideAccess).toBe(true);
    expect(query.where).toEqual({
      and: [{ and: [byPath, ownTenant, publicVisibilityWhere] }, published]
    });
  });

  it('keeps members docs from the tenant api key', () => {
    const query = docsReadQuery(makeRuntime(tenantIdentity), false);
    expect(query.overrideAccess).toBe(false);
    expect(query.where).toEqual({
      and: [{ and: [ownTenant, publicVisibilityWhere] }, published]
    });
  });

  it('leaves visibility to access control for a signed-in member', () => {
    const query = docsReadQuery(makeRuntime(member), false, byPath);
    expect(query.overrideAccess).toBe(false);
    expect(query.where).toEqual({
      and: [{ and: [byPath, ownTenant] }, published]
    });
  });

  it('keeps members docs from a draft read that is no signed-in user', () => {
    const query = docsReadQuery(makeRuntime(tenantIdentity), true, byPath);
    expect(query.overrideAccess).toBe(true);
    expect(query.where).toEqual({
      and: [{ and: [byPath, ownTenant, publicVisibilityWhere] }, ownTenant]
    });
  });

  it('reads nothing without a tenant being served', () => {
    const runtime = {
      payload: { authenticatedUser: tenantIdentity, tenant: null },
      tenantConfig: null
    } as unknown as PayloadRuntime;
    expect(docsReadQuery(runtime, true, byPath)).toBeNull();
  });

  it('scopes to the served tenant when its config could not load', () => {
    const runtime = {
      payload: { authenticatedUser: null, tenant: { id: 7 } },
      tenantConfig: null
    } as unknown as PayloadRuntime;
    expect(docsReadQuery(runtime, false)?.where).toEqual({
      and: [{ tenant: { equals: 7 } }, publicVisibilityWhere]
    });
  });

  it('lets an editor preview a members doc', () => {
    const query = docsReadQuery(makeRuntime(member), true, byPath);
    expect(query.overrideAccess).toBe(false);
    expect(query.where).toEqual({
      and: [{ and: [byPath, ownTenant] }, ownTenant]
    });
  });
});
