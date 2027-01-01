import { type Stub, fakePayload } from '@codeware/shared/util/testing/payload';
import { describe, expect, it, vi } from 'vitest';

import type { PayloadRuntime } from '../payload-runtime.types';

import {
  bucketDailyActivity,
  getCollectionActivity
} from './get-collection-activity';

const NOW = new Date('2027-01-10T12:00:00.000Z');

describe('bucketDailyActivity', () => {
  it('counts per UTC day, oldest first and today last', () => {
    const buckets = bucketDailyActivity(
      [
        '2027-01-10T00:00:00.000Z',
        '2027-01-10T09:00:00.000Z',
        '2027-01-09T23:59:59.999Z',
        '2026-12-28T00:00:00.000Z'
      ],
      NOW
    );

    expect(buckets).toHaveLength(14);
    expect(buckets[13]).toBe(2);
    expect(buckets[12]).toBe(1);
    expect(buckets[0]).toBe(1);
  });

  it('accepts dates as well as strings', () => {
    expect(bucketDailyActivity([new Date(NOW)], NOW, 3)).toEqual([0, 0, 1]);
  });

  it('puts a day boundary on the UTC day, not the local one', () => {
    const now = new Date('2027-01-10T00:30:00.000Z');

    expect(bucketDailyActivity(['2027-01-09T23:30:00.000Z'], now, 3)).toEqual([
      0, 1, 0
    ]);
  });

  it('ignores dates outside the window and invalid ones', () => {
    expect(
      bucketDailyActivity(
        ['2026-12-27T23:59:59.999Z', '2027-01-11T00:00:00.000Z', 'not a date'],
        NOW
      )
    ).toEqual(Array.from({ length: 14 }, () => 0));
  });

  it('gives a zero fortnight for no dates', () => {
    expect(bucketDailyActivity([], NOW)).toEqual(
      Array.from({ length: 14 }, () => 0)
    );
  });
});

type Collection = { slug: string; fields: unknown[]; [key: string]: unknown };

const tenantField = { name: 'tenant', type: 'relationship' };

const runtimeWith = (
  collections: Collection[],
  stubs: {
    find?: Stub<'find'>;
    findVersions?: ReturnType<typeof vi.fn>;
  } = {}
) => {
  const find = vi.fn<Stub<'find'>>(stubs.find ?? (async () => ({ docs: [] })));
  const findVersions =
    stubs.findVersions ?? vi.fn(async () => ({ docs: [] as unknown[] }));
  const payload = fakePayload({
    find,
    findVersions,
    authenticatedUser: null,
    config: { collections }
  } as never);
  return {
    runtime: { payload } as unknown as PayloadRuntime,
    find,
    findVersions
  };
};

const since = { updatedAt: { greater_than_equal: '2026-12-28T00:00:00.000Z' } };

describe('getCollectionActivity', () => {
  it('reads versions, scoped to the tenant under `version`', async () => {
    const findVersions = vi.fn(async () => ({
      docs: [
        { updatedAt: '2027-01-10T08:00:00.000Z' },
        // A select applied to the version's fields leaves only its own
        { version: { updatedAt: '2027-01-09T08:00:00.000Z' } },
        {}
      ]
    }));
    const { runtime, find } = runtimeWith(
      [{ slug: 'pages', versions: { drafts: true }, fields: [tenantField] }],
      { findVersions }
    );

    const activity = await getCollectionActivity(runtime, ['pages'], {
      tenantWhere: { tenant: { in: [1] } },
      now: NOW
    });

    expect(find).not.toHaveBeenCalled();
    expect(findVersions).toHaveBeenCalledWith({
      collection: 'pages',
      where: { and: [since, { 'version.tenant': { in: [1] } }] },
      select: { updatedAt: true, version: { updatedAt: true } },
      depth: 0,
      limit: 500,
      pagination: false,
      sort: '-updatedAt',
      overrideAccess: true,
      user: null
    });
    expect(activity.pages[13]).toBe(1);
    expect(activity.pages[12]).toBe(1);
    expect(activity.pages).toHaveLength(14);
  });

  it('moves the fields of a compound tenant scope under `version`', async () => {
    const { runtime, findVersions } = runtimeWith([
      { slug: 'pages', versions: true, fields: [tenantField] }
    ]);

    await getCollectionActivity(runtime, ['pages'], {
      tenantWhere: { or: [{ tenant: { equals: 1 } }, { tenant: { in: [2] } }] },
      now: NOW
    });

    expect(findVersions.mock.calls[0][0].where).toEqual({
      and: [
        since,
        {
          or: [
            { 'version.tenant': { equals: 1 } },
            { 'version.tenant': { in: [2] } }
          ]
        }
      ]
    });
  });

  it('reads documents for a collection without versions, scoped as is', async () => {
    const { runtime, find, findVersions } = runtimeWith(
      [{ slug: 'media', fields: [tenantField] }],
      {
        find: async () => ({
          docs: [{ updatedAt: '2027-01-09T08:00:00.000Z' }]
        })
      }
    );

    const activity = await getCollectionActivity(runtime, ['media'], {
      tenantWhere: { tenant: { in: [1] } },
      now: NOW
    });

    expect(findVersions).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'media',
        where: { and: [since, { tenant: { in: [1] } }] }
      })
    );
    expect(activity.media[12]).toBe(1);
  });

  it('leaves a collection without a tenant field unscoped', async () => {
    const { runtime, find, findVersions } = runtimeWith([
      { slug: 'faq', fields: [] },
      { slug: 'forms', versions: true, fields: [] }
    ]);

    await getCollectionActivity(runtime, ['faq', 'forms'], {
      tenantWhere: { tenant: { in: [1] } },
      now: NOW
    });

    expect(find.mock.calls[0][0].where).toEqual(since);
    expect(findVersions.mock.calls[0]).toEqual([
      expect.objectContaining({ where: since })
    ]);
  });

  it('omits a slug whose read throws', async () => {
    const { runtime } = runtimeWith(
      [
        { slug: 'docs', fields: [] },
        { slug: 'posts', fields: [] }
      ],
      {
        find: async ({ collection }) => {
          if (collection === 'docs') {
            throw new Error('down');
          }
          return { docs: [] };
        }
      }
    );

    const activity = await getCollectionActivity(runtime, ['docs', 'posts'], {
      now: NOW
    });

    expect(Object.keys(activity)).toEqual(['posts']);
  });

  it('omits a collection without timestamps', async () => {
    const { runtime, find } = runtimeWith([
      { slug: 'preferences', timestamps: false, fields: [] }
    ]);

    expect(
      await getCollectionActivity(runtime, ['preferences'], { now: NOW })
    ).toEqual({});
    expect(find).not.toHaveBeenCalled();
  });
});
