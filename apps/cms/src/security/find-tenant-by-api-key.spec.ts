// @vitest-environment node
import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import { type Mock, vi } from 'vitest';

import { findTenantByApiKey } from './find-tenant-by-api-key';

const tenant = { id: 7, slug: 'moon' };

const payloadWith = (find: Mock) => fakePayload({ secret: 'secret', find });

const req = fakeReq({ transactionID: 'tx' });

// The cache lives in the module, so each test uses its own key
let n = 0;
const nextKey = () => `key-${++n}`;

describe('findTenantByApiKey', () => {
  it('returns a fresh cache entry without querying again', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [tenant] });
    const payload = payloadWith(find);
    const key = nextKey();

    await findTenantByApiKey(payload, key);
    await expect(findTenantByApiKey(payload, key, req)).resolves.toBe(tenant);

    expect(find).toHaveBeenCalledTimes(1);
  });

  it('runs a cold lookup on the request it was given', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [tenant] });

    await expect(
      findTenantByApiKey(payloadWith(find), nextKey(), req)
    ).resolves.toBe(tenant);

    const [[{ req: passed }]] = find.mock.calls;
    expect(passed).toMatchObject({ transactionID: 'tx' });
    // The local API writes to its request, so the caller's stays untouched
    expect(passed).not.toBe(req);
  });

  it('never makes a request-bound caller wait on a pending lookup', async () => {
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise(() => undefined))
      .mockResolvedValue({ docs: [tenant] });
    const payload = payloadWith(find);
    const key = nextKey();

    void findTenantByApiKey(payload, key);
    await expect(findTenantByApiKey(payload, key, req)).resolves.toBe(tenant);

    expect(find).toHaveBeenCalledTimes(2);
  });

  it('shares no pending lookup bound to a request', async () => {
    let settle: (value: unknown) => void = () => undefined;
    const find = vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (settle = resolve)))
      .mockResolvedValue({ docs: [tenant] });
    const payload = payloadWith(find);
    const key = nextKey();

    // Both lookups start within the same millisecond
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);

    const bound = findTenantByApiKey(payload, key, req);
    await expect(findTenantByApiKey(payload, key)).resolves.toBe(tenant);

    expect(find).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenLastCalledWith(
      expect.objectContaining({ req: undefined })
    );

    const stale = { id: 7, slug: 'old-moon' };
    settle({ docs: [stale] });
    await expect(bound).resolves.toBe(stale);

    // The older request-bound read doesn't replace the newer entry
    await expect(findTenantByApiKey(payload, key)).resolves.toBe(tenant);
    expect(find).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('caches the settled tenant of a request-bound lookup', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [tenant] });
    const payload = payloadWith(find);
    const key = nextKey();

    await findTenantByApiKey(payload, key, req);
    await expect(findTenantByApiKey(payload, key)).resolves.toBe(tenant);

    expect(find).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['without', undefined],
    ['with', req]
  ])('caches no failed lookup %s a request', async (_, withReq) => {
    const find = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout exceeded'))
      .mockResolvedValue({ docs: [tenant] });
    const payload = payloadWith(find);
    const key = nextKey();

    await expect(findTenantByApiKey(payload, key, withReq)).rejects.toThrow(
      'timeout exceeded'
    );
    await expect(findTenantByApiKey(payload, key, withReq)).resolves.toBe(
      tenant
    );

    expect(find).toHaveBeenCalledTimes(2);
  });
});
