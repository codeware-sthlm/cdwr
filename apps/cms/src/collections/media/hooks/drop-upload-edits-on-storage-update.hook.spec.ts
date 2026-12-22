import { dropUploadEditsOnStorageUpdate } from './drop-upload-edits-on-storage-update.hook';

type HookArgs = Parameters<typeof dropUploadEditsOnStorageUpdate>[0];

const uploadEdits = { crop: { x: 0, y: 0, width: 50, height: 50 } };

const run = (
  operation: string,
  req: { context?: Record<string, unknown>; query?: Record<string, unknown> }
) => {
  const args = { req };
  const result = dropUploadEditsOnStorageUpdate({
    args,
    operation
  } as unknown as HookArgs);
  return { args, result };
};

describe('dropUploadEditsOnStorageUpdate', () => {
  it('drops the edits from the storage plugin update', () => {
    const { args, result } = run('update', {
      context: { skipCloudStorage: true },
      query: { uploadEdits, depth: '0' }
    });

    expect(result).toBe(args);
    expect(args.req.query).toEqual({ depth: '0' });
  });

  it('keeps the edits on an editor update', () => {
    const { args } = run('update', { context: {}, query: { uploadEdits } });

    expect(args.req.query).toEqual({ uploadEdits });
  });

  it('keeps the edits on a create', () => {
    const { args } = run('create', {
      context: { skipCloudStorage: true },
      query: { uploadEdits }
    });

    expect(args.req.query).toEqual({ uploadEdits });
  });

  it('accepts a request without a query', () => {
    const { args, result } = run('update', {
      context: { skipCloudStorage: true }
    });

    expect(result).toBe(args);
  });
});
