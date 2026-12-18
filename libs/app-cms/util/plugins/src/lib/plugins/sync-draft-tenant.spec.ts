import { syncDraftTenant } from './sync-draft-tenant';

type Args = Parameters<typeof syncDraftTenant>[0];
type Row = { tenant?: number | null; _status?: string | null } | null;

const setup = (
  row: Row,
  overrides: Record<string, unknown> = {},
  clash: { id: number } | null = null
) => {
  const findOne = vi.fn().mockResolvedValueOnce(row).mockResolvedValue(clash);
  const updateOne = vi.fn().mockResolvedValue({});
  const warn = vi.fn();
  const req = { payload: { db: { findOne, updateOne }, logger: { warn } } };
  const args = {
    collection: { slug: 'docs', versions: { drafts: {} } },
    data: { _status: 'draft' },
    operation: 'update',
    originalDoc: { id: 1 },
    req,
    value: 5,
    ...overrides
  } as unknown as Args;
  return { args, findOne, updateOne, warn, req };
};

describe('syncDraftTenant', () => {
  it('skips a create', async () => {
    const { args, findOne, updateOne } = setup(null, { operation: 'create' });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('skips a collection without drafts', async () => {
    const { args, findOne, updateOne } = setup(null, {
      collection: { slug: 'docs', versions: false }
    });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('skips a publish without a db call', async () => {
    const { args, findOne, updateOne } = setup(null, {
      data: { _status: 'published' }
    });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('skips without a document id', async () => {
    const { args, findOne, updateOne } = setup(null, { originalDoc: {} });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('skips an undefined tenant value', async () => {
    const { args, findOne, updateOne } = setup(null, { value: undefined });
    expect(await syncDraftTenant(args)).toBeUndefined();
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('leaves a main row that already has the tenant', async () => {
    const { args, findOne, updateOne } = setup({ tenant: 5 });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('writes the tenant to a main row without one', async () => {
    const { args, findOne, updateOne, req } = setup({ tenant: null });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).toHaveBeenCalledWith({
      collection: 'docs',
      req,
      select: { tenant: true, _status: true },
      where: { id: { equals: 1 } }
    });
    expect(updateOne).toHaveBeenCalledWith({
      id: 1,
      collection: 'docs',
      data: { tenant: 5 },
      req,
      returning: false
    });
  });

  it('writes the id of a populated tenant value over another tenant', async () => {
    const { args, updateOne, req } = setup({ tenant: 3 }, { value: { id: 5 } });
    expect(await syncDraftTenant(args)).toEqual({ id: 5 });
    expect(updateOne).toHaveBeenCalledWith({
      id: 1,
      collection: 'docs',
      data: { tenant: 5 },
      req,
      returning: false
    });
  });

  it('writes a cleared tenant', async () => {
    const { args, updateOne, req } = setup({ tenant: 3 }, { value: null });
    expect(await syncDraftTenant(args)).toBeNull();
    expect(updateOne).toHaveBeenCalledWith({
      id: 1,
      collection: 'docs',
      data: { tenant: null },
      req,
      returning: false
    });
  });

  it('does nothing when the main row is missing', async () => {
    const { args, updateOne } = setup(null);
    expect(await syncDraftTenant(args)).toBe(5);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('leaves a published main row alone', async () => {
    const { args, findOne, updateOne } = setup({
      tenant: 3,
      _status: 'published'
    });
    expect(await syncDraftTenant(args)).toBe(5);
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(updateOne).not.toHaveBeenCalled();
  });

  describe('with a unique index including the tenant', () => {
    const indexed = {
      collection: {
        slug: 'docs',
        versions: { drafts: {} },
        indexes: [{ fields: ['tenant', 'path'], unique: true }]
      },
      data: { _status: 'draft', path: 'getting-started' }
    };

    it('skips the write and warns when another row clashes', async () => {
      const { args, findOne, updateOne, warn } = setup({ tenant: 3 }, indexed, {
        id: 2
      });
      expect(await syncDraftTenant(args)).toBe(5);
      expect(findOne).toHaveBeenCalledTimes(2);
      expect(updateOne).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('skips the clash check for a cleared tenant', async () => {
      const { args, findOne, updateOne } = setup(
        { tenant: 3 },
        {
          ...indexed,
          value: null,
          data: { _status: 'draft', path: 'x' }
        },
        { id: 2 }
      );
      expect(await syncDraftTenant(args)).toBeNull();
      expect(findOne).toHaveBeenCalledTimes(1);
      expect(updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ data: { tenant: null } })
      );
    });

    it('writes when no row clashes', async () => {
      const { args, updateOne, warn } = setup({ tenant: 3 }, indexed);
      expect(await syncDraftTenant(args)).toBe(5);
      expect(updateOne).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
