import { type Mock, vi } from 'vitest';

import { markMediaExternal } from './mark-media-external.hook';

const fields = [{ name: 'img', type: 'upload', relationTo: 'media' }];

const run = ({
  publishedOnly,
  doc,
  update = vi.fn().mockResolvedValue({ docs: [], errors: [] }),
  localeCodes,
  findByID = vi.fn()
}: {
  publishedOnly: boolean;
  doc: Record<string, unknown>;
  update?: Mock;
  localeCodes?: string[];
  findByID?: Mock;
}) => {
  const args = {
    doc,
    collection: { slug: 'pages', fields },
    req: {
      payload: {
        config: {
          blocks: [],
          localization: localeCodes ? { localeCodes } : false
        },
        update,
        findByID
      }
    }
  };
  const result = markMediaExternal({ publishedOnly })(
    args as unknown as Parameters<ReturnType<typeof markMediaExternal>>[0]
  );
  return { result, update, findByID, args };
};

describe('markMediaExternal', () => {
  it('marks referenced media external in the same request', async () => {
    const doc = { _status: 'published', img: 3, tenant: 7 };
    const { result, update, args } = run({ publishedOnly: true, doc });

    await expect(result).resolves.toBe(doc);
    expect(update).toHaveBeenCalledWith({
      collection: 'media',
      where: {
        and: [
          { id: { in: [3] } },
          {
            or: [
              { external: { equals: false } },
              { external: { exists: false } }
            ]
          },
          { tenant: { equals: 7 } }
        ]
      },
      data: { external: true },
      depth: 0,
      select: { external: true },
      overrideAccess: true,
      req: args.req
    });
  });

  it('only marks media of the document tenant, populated or an id', async () => {
    const { result, update } = run({
      publishedOnly: false,
      doc: { img: 3, tenant: { id: 7 } }
    });

    await result;
    expect(update.mock.calls[0][0].where.and[2]).toEqual({
      tenant: { equals: 7 }
    });
  });

  it('marks nothing for a document without a tenant', async () => {
    const { result, update } = run({ publishedOnly: false, doc: { img: 3 } });

    await result;
    expect(update).not.toHaveBeenCalled();
  });

  it('skips drafts when publishedOnly', async () => {
    const { result, update } = run({
      publishedOnly: true,
      doc: { _status: 'draft', img: 3, tenant: 7 }
    });

    await result;
    expect(update).not.toHaveBeenCalled();
  });

  it('marks drafts when not publishedOnly', async () => {
    const { result, update } = run({
      publishedOnly: false,
      doc: { img: 3, tenant: 7 }
    });

    await result;
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('does not write when nothing points at media', async () => {
    const { result, update } = run({
      publishedOnly: false,
      doc: { img: null, tenant: 7 }
    });

    await result;
    expect(update).not.toHaveBeenCalled();
  });

  it('reads every locale and unions the media', async () => {
    const findByID = vi
      .fn()
      .mockImplementation(({ locale }: { locale: string }) =>
        Promise.resolve({ en: { img: 1 }, sv: { img: 2 } }[locale])
      );
    const { result, update, args } = run({
      publishedOnly: true,
      doc: { id: 9, _status: 'published', img: 1, tenant: 7 },
      localeCodes: ['en', 'sv'],
      findByID
    });

    await result;
    expect(findByID).toHaveBeenCalledTimes(2);
    expect(findByID).toHaveBeenCalledWith({
      collection: 'pages',
      id: 9,
      locale: 'sv',
      depth: 0,
      draft: false,
      overrideAccess: true,
      req: args.req
    });
    expect(update.mock.calls[0][0].where.and[0]).toEqual({
      id: { in: [1, 2] }
    });
  });

  it('lets a failed write fail the save', async () => {
    const { result } = run({
      publishedOnly: false,
      doc: { img: 3, tenant: 7 },
      update: vi.fn().mockRejectedValue(new Error('db down'))
    });

    await expect(result).rejects.toThrow('db down');
  });

  it('fails the save when a document could not be updated', async () => {
    const { result } = run({
      publishedOnly: false,
      doc: { img: 3, tenant: 7 },
      update: vi.fn().mockResolvedValue({
        docs: [],
        errors: [{ id: 3, message: 'locked' }]
      })
    });

    await expect(result).rejects.toThrow('3: locked');
  });
});
