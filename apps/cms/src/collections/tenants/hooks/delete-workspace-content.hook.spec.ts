import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities';
import * as Sentry from '@sentry/nextjs';
import type {
  CollectionAfterDeleteHook,
  CollectionBeforeDeleteHook,
  CollectionBeforeOperationHook
} from 'payload';

import { hasProvisioningTraces } from '../../../provisioning/provisioning-traces';

import {
  deleteWorkspaceContentHook,
  deleteWorkspaceMediaHook,
  refuseBulkWorkspaceDelete
} from './delete-workspace-content.hook';

jest.mock('payload', () => ({
  generateCookie: () => 'payload-tenant=; Max-Age=0',
  mergeHeaders: (a: Headers, b: Headers) => {
    b.forEach((value, key) => a.append(key, value));
    return a;
  },
  APIError: class APIError extends Error {
    status?: number;
    constructor(message: string, status?: number) {
      super(message);
      this.status = status;
    }
  }
}));
jest.mock('@codeware/app-cms/util/i18n', () => ({
  customT: () => (key: string, vars?: Record<string, string>) =>
    vars ? `${key} ${JSON.stringify(vars)}` : key
}));
// The ESM-only helper is pulled in through the misc barrel
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn()
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));
jest.mock('../../../provisioning/provisioning-traces', () => ({
  hasProvisioningTraces: jest.fn()
}));
const cookieTenant = getTenantFromCookie as jest.Mock;
const traces = hasProvisioningTraces as jest.Mock;

const TENANT = 7;

const find = jest.fn();
const findByID = jest.fn();
const update = jest.fn();
const del = jest.fn();
const logError = jest.fn();

/** Every call in the order made, resolved after its own turn to catch parallel runs */
const calls: string[] = [];

const req: Record<string, unknown> = {
  t: jest.fn(),
  headers: new Headers(),
  payload: { find, findByID, update, delete: del, logger: { error: logError } }
};

const run = () =>
  deleteWorkspaceContentHook({
    id: TENANT,
    req
  } as unknown as Parameters<CollectionBeforeDeleteHook>[0]);

/** The embed sits in a content block's column, as the block config nests it */
const embed = (reusableContent: number) => ({
  blockType: 'content',
  columns: [{ blocks: [{ blockType: 'reusable-content', reusableContent }] }]
});

const runAfter = (id = TENANT) =>
  deleteWorkspaceMediaHook({
    id,
    req
  } as unknown as Parameters<CollectionAfterDeleteHook>[0]);

/** Reusable content documents of the workspace, as found at depth 0 */
const givenReusable = (docs: Array<{ id: number; embeds?: number[] }>) =>
  find.mockImplementation(async ({ collection }) => {
    calls.push(`find:${collection}`);
    if (collection === 'users') {
      return { docs: [] };
    }
    return {
      docs: docs.map(({ id, embeds = [] }) => ({
        id,
        title: `Doc ${id}`,
        layout: [{ blockType: 'card' }, ...embeds.map(embed)]
      }))
    };
  });

const expectedOrder = [
  'tour-signups',
  'form-submissions',
  'site-settings',
  'navigation',
  'tours',
  'places',
  'docs',
  'posts',
  'pages',
  'reusable-content',
  'forms',
  'custom-themes',
  'custom-components',
  'categories',
  'tags',
  'media'
];

beforeEach(() => {
  jest.resetAllMocks();
  calls.length = 0;
  delete req.responseHeaders;
  findByID.mockResolvedValue({ id: TENANT, deployment: null });
  find.mockImplementation(async ({ collection }) => {
    calls.push(`find:${collection}`);
    return { docs: [] };
  });
  update.mockImplementation(async ({ collection, id }) => {
    calls.push(`update:${collection}:${id}`);
  });
  del.mockImplementation(async ({ collection, id }) => {
    calls.push(`delete:${collection}${id === undefined ? '' : `:${id}`}`);
    // A later call starting before this resolves would reorder the log
    await new Promise((resolve) => setTimeout(resolve, 1));
    return { docs: [], errors: [] };
  });
});

describe('deleteWorkspaceContentHook', () => {
  it.each([
    ['active', 'active', false],
    ['pending with provisioning traces', 'pending', true]
  ])(
    'refuses a deployed workspace, %s, before anything is touched',
    async (_, status, provisioned) => {
      findByID.mockResolvedValue({ id: TENANT, deployment: 'acme', status });
      traces.mockResolvedValue(provisioned);

      await expect(run()).rejects.toMatchObject({
        message: 'validation:workspaceDeployed',
        status: 400
      });
      expect(find).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
    }
  );

  it('deletes a pending signup whose deployment is only a reserved name', async () => {
    findByID.mockResolvedValue({
      id: TENANT,
      deployment: 'acme',
      status: 'pending'
    });
    traces.mockResolvedValue(false);

    await run();

    expect(calls).toContain('delete:agents');
  });

  it('refuses a pending deployed workspace when its traces cannot be read', async () => {
    findByID.mockResolvedValue({
      id: TENANT,
      deployment: 'acme',
      status: 'pending'
    });
    traces.mockRejectedValue(new Error('Infisical down'));

    await expect(run()).rejects.toThrow('Infisical down');
    expect(del).not.toHaveBeenCalled();
  });

  it('removes the workspace from the memberships and keeps the users', async () => {
    find.mockImplementation(async ({ collection }) =>
      collection === 'users'
        ? {
            docs: [
              {
                id: 1,
                tenants: [
                  { id: 'a', tenant: TENANT, role: 'admin' },
                  { id: 'b', tenant: 9, role: 'editor' }
                ]
              },
              { id: 2, tenants: [{ id: 'c', tenant: TENANT, role: 'admin' }] }
            ]
          }
        : { docs: [] }
    );

    await run();

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        where: { 'tenants.tenant': { equals: TENANT } }
      })
    );
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        id: 1,
        data: { tenants: [{ id: 'b', tenant: 9, role: 'editor' }] },
        context: { workspaceDelete: true }
      })
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2, data: { tenants: [] } })
    );
    expect(del).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users' })
    );
  });

  it('deletes the agents of the workspace', async () => {
    await run();

    expect(del).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'agents',
        where: { tenant: { equals: TENANT } }
      })
    );
  });

  it('deletes sequentially in the fixed order, media last', async () => {
    givenReusable([{ id: 5 }]);

    await run();

    expect(
      calls
        .filter((c) => c.startsWith('delete:'))
        .map((c) => c.slice(7).replace(/:\d+$/, ''))
    ).toEqual(['agents', ...expectedOrder.filter((c) => c !== 'media')]);
  });

  it('puts the request and the context flag on every call', async () => {
    find.mockImplementation(async ({ collection }) => ({
      docs: collection === 'media' ? [{ id: 31 }] : []
    }));

    await run();
    await runAfter();

    const all = [...find.mock.calls, ...update.mock.calls, ...del.mock.calls];
    expect(all.length).toBeGreaterThan(expectedOrder.length);
    for (const [args] of all) {
      expect(args).toMatchObject({ req, overrideAccess: true, trash: true });
    }
    for (const [args] of [...update.mock.calls, ...del.mock.calls]) {
      expect(args.context).toEqual({ workspaceDelete: true });
    }
  });

  it('deletes reusable content embedding-first', async () => {
    // 1 embeds 2, 2 embeds 3, 4 stands alone
    givenReusable([
      { id: 3 },
      { id: 2, embeds: [3] },
      { id: 1, embeds: [2] },
      { id: 4 }
    ]);

    await run();

    const ids = del.mock.calls
      .filter(([args]) => args.collection === 'reusable-content')
      .map(([args]) => args.id);
    expect(ids).toHaveLength(4);
    expect(ids.indexOf(1)).toBeLessThan(ids.indexOf(2));
    expect(ids.indexOf(2)).toBeLessThan(ids.indexOf(3));
  });

  it('throws naming the documents of an embedding cycle', async () => {
    givenReusable([
      { id: 1, embeds: [2] },
      { id: 2, embeds: [1] }
    ]);

    await expect(run()).rejects.toMatchObject({
      message: expect.stringContaining('Doc 1'),
      status: 400
    });
    expect(del).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'forms' })
    );
  });

  it('throws when a bulk delete reports a failed document', async () => {
    del.mockResolvedValueOnce({
      docs: [],
      errors: [{ id: 1, message: 'nope' }]
    });

    await expect(run()).rejects.toMatchObject({ status: 500 });
  });

  it('leaves the media to the afterDelete hook, which deletes it by id', async () => {
    find.mockImplementation(async ({ collection }) => ({
      docs: collection === 'media' ? [{ id: 31 }, { id: 32 }] : []
    }));

    await run();

    expect(del).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'media' })
    );

    await runAfter();

    expect(del).toHaveBeenLastCalledWith(
      expect.objectContaining({
        collection: 'media',
        where: { id: { in: [31, 32] } }
      })
    );
  });

  it('deletes no media for a workspace it did not collect for', async () => {
    await runAfter(99);

    expect(del).not.toHaveBeenCalled();
  });

  it('clears the workspace cookie only for the deleted workspace', async () => {
    cookieTenant.mockReturnValue(99);
    await runAfter();
    expect(req.responseHeaders).toBeUndefined();

    cookieTenant.mockReturnValue(TENANT);
    await runAfter();
    expect((req.responseHeaders as Headers).get('Set-Cookie')).toContain(
      'payload-tenant='
    );
  });

  it('throws on a reusable content cycle before any write', async () => {
    givenReusable([
      { id: 1, embeds: [2] },
      { id: 2, embeds: [1] }
    ]);

    await expect(run()).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('logs and reports media that could not be deleted without throwing', async () => {
    find.mockImplementation(async ({ collection }) => ({
      docs: collection === 'media' ? [{ id: 31 }, { id: 32 }] : []
    }));
    await run();
    del.mockResolvedValueOnce({
      docs: [],
      errors: [{ id: 32, message: 'S3 said no' }]
    });

    await expect(runAfter()).resolves.toBeUndefined();

    expect(logError).toHaveBeenCalledWith(expect.stringContaining('32'));
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('reports a media delete that throws instead of throwing', async () => {
    find.mockImplementation(async ({ collection }) => ({
      docs: collection === 'media' ? [{ id: 31 }] : []
    }));
    await run();
    del.mockRejectedValueOnce(new Error('boom'));

    await expect(runAfter()).resolves.toBeUndefined();

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe('refuseBulkWorkspaceDelete', () => {
  // Payload reports a delete by id as `delete` too, so the args tell them apart
  const op = (args: object) =>
    refuseBulkWorkspaceDelete({
      args,
      operation: 'delete',
      req: { t: jest.fn() }
    } as unknown as Parameters<CollectionBeforeOperationHook<'tenants'>>[0]);

  it('refuses a delete by where', () => {
    expect(() => op({ where: { id: { equals: 1 } } })).toThrow(
      'validation:workspaceBulkDelete'
    );
  });

  it('lets a delete by id through', () => {
    expect(op({ id: 1 })).toEqual({ id: 1 });
  });
});
