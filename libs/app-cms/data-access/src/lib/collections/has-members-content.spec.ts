import { type Stub, fakePayload } from '@codeware/shared/util/testing/payload';
import { describe, expect, it, vi } from 'vitest';

import type { PayloadRuntime } from '../payload-runtime.types';

import {
  hasMembersContent,
  tenantHasMembersContent
} from './has-members-content';

const payloadWith = (totals: Record<string, number | Error>) => {
  const count = vi.fn<Stub<'count'>>(async ({ collection }) => {
    const total = totals[collection] ?? 0;
    if (total instanceof Error) {
      throw total;
    }
    return { totalDocs: total };
  });
  return { payload: fakePayload({ count }), count };
};

const counted = (count: ReturnType<typeof vi.fn>) =>
  count.mock.calls.map(([args]) => args.collection);

describe('tenantHasMembersContent', () => {
  it('finds members content in any gated collection', async () => {
    const { payload, count } = payloadWith({ posts: 1 });

    expect(await tenantHasMembersContent(payload, 7)).toBe(true);
    expect(counted(count)).toEqual(['docs', 'pages', 'posts']);
  });

  it('counts past access control, scoped to the tenant', async () => {
    const { payload, count } = payloadWith({ docs: 1 });

    await tenantHasMembersContent(payload, 7);

    expect(count).toHaveBeenCalledWith({
      collection: 'docs',
      where: {
        and: [{ tenant: { equals: 7 } }, { visibility: { equals: 'members' } }]
      },
      overrideAccess: true
    });
  });

  it('counts only the collections asked for', async () => {
    const { payload, count } = payloadWith({ pages: 3 });

    expect(
      await tenantHasMembersContent(payload, 7, { collections: ['docs'] })
    ).toBe(false);
    expect(counted(count)).toEqual(['docs']);
  });

  it('counts only published or pre-drafts documents when asked', async () => {
    const { payload, count } = payloadWith({ docs: 1 });

    await tenantHasMembersContent(payload, 7, {
      collections: ['docs'],
      published: true
    });

    expect(count.mock.calls[0][0].where).toEqual({
      and: [
        { tenant: { equals: 7 } },
        { visibility: { equals: 'members' } },
        {
          or: [
            { _status: { equals: 'published' } },
            { _status: { exists: false } }
          ]
        }
      ]
    });
  });

  it('skips a failed count', async () => {
    const { payload } = payloadWith({ docs: new Error('down'), pages: 1 });

    expect(await tenantHasMembersContent(payload, 7)).toBe(true);
  });

  it('throws a failed count when strict', async () => {
    const { payload } = payloadWith({ docs: new Error('down') });

    await expect(
      tenantHasMembersContent(payload, 7, { strict: true })
    ).rejects.toThrow('down');
  });
});

describe('hasMembersContent', () => {
  it('answers false without a tenant', async () => {
    const { payload, count } = payloadWith({ docs: 1 });

    expect(
      await hasMembersContent({
        payload,
        tenantConfig: null
      } as unknown as PayloadRuntime)
    ).toBe(false);
    expect(count).not.toHaveBeenCalled();
  });

  it('passes the collections on', async () => {
    const { payload, count } = payloadWith({ docs: 1 });
    const runtime = {
      payload,
      tenantConfig: { tenant: { id: 7 } }
    } as unknown as PayloadRuntime;

    expect(await hasMembersContent(runtime, { collections: ['docs'] })).toBe(
      true
    );
    expect(counted(count)).toEqual(['docs']);
  });
});
