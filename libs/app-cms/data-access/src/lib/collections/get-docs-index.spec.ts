import { describe, expect, it, vi } from 'vitest';

import type {
  AuthenticatedPayload,
  PayloadRuntime
} from '../payload-runtime.types';

import { getDocsIndex } from './get-docs-index';

describe('getDocsIndex', () => {
  function setup(docs: Array<Record<string, unknown>>) {
    const find = vi.fn().mockResolvedValue({ docs });
    const runtime = {
      payload: {
        authenticatedUser: null,
        asVisitor: true,
        tenant: null,
        find
      } as unknown as AuthenticatedPayload,
      tenantConfig: { tenant: { id: 42 } } as PayloadRuntime['tenantConfig']
    };
    return { runtime, find };
  }

  const entry = { id: 1, title: 'One', path: 'one', order: 0 };

  it('dates an imported doc by the last commit of its file', async () => {
    const { runtime, find } = setup([
      {
        ...entry,
        source: { committedAt: '2026-10-05T08:00:00.000Z' },
        updatedAt: '2026-11-22T12:00:00.000Z'
      }
    ]);

    const [first] = await getDocsIndex(runtime);

    expect(first?.updatedAt).toBe('2026-10-05T08:00:00.000Z');
    expect(find.mock.calls[0][0].select.source).toEqual({ committedAt: true });
  });

  it('dates a hand-written doc by its own update time', async () => {
    const { runtime } = setup([
      { ...entry, source: {}, updatedAt: '2026-11-22T12:00:00.000Z' },
      { ...entry, id: 2, updatedAt: '2026-11-23T12:00:00.000Z' }
    ]);

    const index = await getDocsIndex(runtime);

    expect(index.map((doc) => doc.updatedAt)).toEqual([
      '2026-11-22T12:00:00.000Z',
      '2026-11-23T12:00:00.000Z'
    ]);
  });
});
