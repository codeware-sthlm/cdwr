// @vitest-environment node
import type { CollectionAfterDeleteHook } from 'payload';
import { vi } from 'vitest';

import { removeDeletedReferences } from './remove-deleted-references.hook';

// The ESM-only helper is pulled in through the misc barrel
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('@codeware/app-cms/data-access', () => ({
  readTenant: vi.fn()
}));

const find = vi.fn();
const update = vi.fn();
const info = vi.fn();
const error = vi.fn();

const makeReq = (context: Record<string, unknown>) => ({
  context,
  payload: { find, update, logger: { info, error } }
});

const link = (relationTo: 'pages' | 'posts', value: number | null) => ({
  type: 'link',
  reference: value === null ? null : { relationTo, value }
});

const group = (children: Array<ReturnType<typeof link>>) => ({
  type: 'group',
  label: 'Group',
  children
});

const run = (
  slug: 'pages' | 'posts',
  id: number,
  items: unknown[] | null,
  context: Record<string, unknown> = {},
  tenant: unknown = 7
) => {
  find.mockResolvedValue({ docs: [{ id: 1, items }] });
  return removeDeletedReferences({
    collection: { slug },
    doc: { id, tenant },
    id,
    req: makeReq(context)
  } as unknown as Parameters<CollectionAfterDeleteHook>[0]);
};

const hookArgs = (id: number, req: ReturnType<typeof makeReq>) =>
  ({
    collection: { slug: 'pages' },
    doc: { id, tenant: 7 },
    id,
    req
  }) as unknown as Parameters<CollectionAfterDeleteHook>[0];

const written = () => update.mock.calls[0][0].data.items;

describe('removeDeletedReferences', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reads the navigation of the deleted document tenant', async () => {
    await run('posts', 5, [link('pages', 1)]);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'navigation',
        where: { tenant: { equals: 7 } },
        depth: 0,
        overrideAccess: true
      })
    );
  });

  it('removes a link to the deleted post', async () => {
    await run('posts', 5, [link('posts', 5), link('pages', 5)]);
    expect(written()).toEqual([link('pages', 5)]);
  });

  it('removes a group child and keeps the group with its other links', async () => {
    await run('pages', 3, [group([link('pages', 3), link('posts', 3)])]);
    expect(written()).toEqual([group([link('posts', 3)])]);
  });

  it('removes a group left with no links', async () => {
    await run('pages', 3, [group([link('pages', 3)]), link('pages', 4)]);
    expect(written()).toEqual([link('pages', 4)]);
  });

  it('removes an item that already points at nothing', async () => {
    await run('posts', 5, [link('posts', null), link('pages', 4)]);
    expect(written()).toEqual([link('pages', 4)]);
  });

  it('matches a populated reference by id', async () => {
    await run('posts', 5, [
      { type: 'link', reference: { relationTo: 'posts', value: { id: 5 } } }
    ]);
    expect(written()).toEqual([]);
  });

  it('writes nothing when no item changes', async () => {
    await run('posts', 5, [link('posts', 6), group([link('pages', 5)])]);
    expect(update).not.toHaveBeenCalled();
  });

  it('writes nothing for a navigation without items', async () => {
    await run('posts', 5, null);
    expect(update).not.toHaveBeenCalled();
  });

  it('skips a workspace delete', async () => {
    await run('posts', 5, [link('posts', 5)], { workspaceDelete: true });
    expect(find).not.toHaveBeenCalled();
  });

  it('logs a failed write and lets the delete go on', async () => {
    update.mockRejectedValue(new Error('invalid'));
    await expect(run('posts', 5, [link('posts', 5)])).resolves.toEqual({
      id: 5,
      tenant: 7
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('invalid'));
  });

  it('reads the navigation again after the previous clean-up of a bulk delete', async () => {
    // The store a bulk delete of pages 1 and 2 shares
    let items: unknown[] = [
      link('pages', 1),
      link('pages', 2),
      link('pages', 3)
    ];
    find.mockImplementation(async () => ({ docs: [{ id: 1, items }] }));
    update.mockImplementation(async ({ data }) => {
      items = data.items;
    });

    const req = makeReq({});
    await Promise.all([
      removeDeletedReferences(hookArgs(1, req)),
      removeDeletedReferences(hookArgs(2, req))
    ]);

    expect(items).toEqual([link('pages', 3)]);
  });

  it('skips a document without a tenant', async () => {
    await run('posts', 5, [link('posts', 5)], {}, null);
    expect(find).not.toHaveBeenCalled();
  });
});
