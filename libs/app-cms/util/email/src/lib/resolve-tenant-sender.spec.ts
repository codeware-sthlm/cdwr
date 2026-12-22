import type { Tenant } from '@codeware/shared/util/payload-types';
import { type Stub, fakePayload } from '@codeware/shared/util/testing/payload';
import { describe, expect, it, vi } from 'vitest';

import { resolveTenantSender } from './resolve-tenant-sender';

const setup = (result: Awaited<ReturnType<Stub<'findByID'>>> | Error) => {
  const findByID = vi.fn<Stub<'findByID'>>(async () => {
    if (result instanceof Error) {
      throw result;
    }
    return result;
  });
  const logger = { error: vi.fn() };
  const payload = fakePayload({ findByID, logger });
  return { payload, findByID, logger };
};

const own = (overrides: Partial<NonNullable<Tenant['mailSender']>> = {}) => ({
  mailSender: {
    kind: 'own' as const,
    name: 'Fjord Tours',
    address: 'hello@fjord.example',
    ...overrides
  }
});

describe('resolveTenantSender', () => {
  it('returns undefined without a read when there is no tenant id', async () => {
    const { payload, findByID } = setup(own());

    expect(await resolveTenantSender(payload, undefined)).toBeUndefined();
    expect(await resolveTenantSender(payload, null)).toBeUndefined();
    expect(await resolveTenantSender(payload, '')).toBeUndefined();
    expect(findByID).not.toHaveBeenCalled();
  });

  it('returns a quoted sender for a workspace on its own domain', async () => {
    const { payload } = setup(own());

    expect(await resolveTenantSender(payload, 7)).toBe(
      '"Fjord Tours" <hello@fjord.example>'
    );
  });

  it('returns undefined for the default kind', async () => {
    const { payload } = setup(own({ kind: 'default' }));

    expect(await resolveTenantSender(payload, 7)).toBeUndefined();
  });

  it('returns undefined when the name or the address is missing', async () => {
    expect(
      await resolveTenantSender(setup(own({ name: '' })).payload, 7)
    ).toBeUndefined();
    expect(
      await resolveTenantSender(setup(own({ address: null })).payload, 7)
    ).toBeUndefined();
  });

  it('returns undefined when the workspace is not found', async () => {
    const { payload } = setup(null);

    expect(await resolveTenantSender(payload, 7)).toBeUndefined();
  });

  it('returns undefined and logs when the read throws', async () => {
    const { payload, logger } = setup(new Error('db down'));

    expect(await resolveTenantSender(payload, 7)).toBeUndefined();
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('escapes a quote in the name', async () => {
    const { payload } = setup(own({ name: 'The "Best" Tours' }));

    expect(await resolveTenantSender(payload, 7)).toBe(
      '"The \\"Best\\" Tours" <hello@fjord.example>'
    );
  });

  it('reads only the sender, past access control', async () => {
    const { payload, findByID } = setup(own());

    await resolveTenantSender(payload, 7);

    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'tenants',
        id: 7,
        overrideAccess: true,
        select: { mailSender: true }
      })
    );
  });
});
