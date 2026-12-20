import { join } from 'node:path';

import type { Doc } from '@codeware/shared/util/payload-types';
import type { Payload } from 'payload';

import { DOCS_VISIBILITY, importDocs } from './import-docs';

const { ensureMedia, findMediaId, convertMarkdownToLexical } = vi.hoisted(
  () => ({
    ensureMedia: vi.fn(async (..._args: unknown[]) => ({ id: 501 })),
    findMediaId: vi.fn(
      async (..._args: unknown[]): Promise<number | undefined> => undefined
    ),
    convertMarkdownToLexical: vi.fn(
      async (_config: unknown, markdown: string, _editor: unknown) => ({
        root: {
          type: 'root',
          version: 1,
          direction: 'ltr',
          format: '',
          indent: 0,
          children: [
            {
              type: 'paragraph',
              version: 1,
              children: [{ type: 'text', text: markdown }]
            }
          ]
        }
      })
    )
  })
);

vi.mock('@codeware/app-cms/feature/seed', () => ({
  ensureMedia,
  findMediaId
}));
vi.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical
}));

const root = join(import.meta.dirname, '__fixtures__', 'repo');
const editorConfig = { sentinel: true };
const alertConfig = { sentinel: 'alert' };

type Written = { op: string; data?: Record<string, unknown>; id?: number };

/** Sort object keys in reverse, as a jsonb round trip may reorder them. */
const shuffle = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(shuffle)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([k, v]) => [k, shuffle(v)])
        )
      : value;

const fakePayload = (existing: Array<Partial<Doc>> = []) => {
  const writes: Written[] = [];
  const tx: string[] = [];
  const seen: Array<Record<string, unknown>> = [];
  let nextId = 1000;

  const payload = {
    config: {
      localization: false,
      blocks: [
        { slug: 'code', fields: [] },
        {
          slug: 'alert',
          fields: [{ name: 'content', editor: { editorConfig: alertConfig } }]
        }
      ]
    },
    collections: {
      docs: {
        config: { fields: [{ name: 'content', editor: { editorConfig } }] }
      }
    },
    db: {
      beginTransaction: vi.fn(async () => 'tx-1'),
      commitTransaction: vi.fn(async () => void tx.push('commit')),
      rollbackTransaction: vi.fn(async () => void tx.push('rollback'))
    },
    find: vi.fn(async (args: { collection: string }) => {
      seen.push(args);
      if (args.collection === 'tenants') {
        return { docs: [{ id: 7, slug: 'acme' }] };
      }
      if (args.collection === 'docs') {
        return { docs: existing };
      }
      return { docs: [] };
    }),
    create: vi.fn(async (args: { data: Record<string, unknown> }) => {
      seen.push(args);
      writes.push({ op: 'create', data: args.data });
      return { id: ++nextId, ...args.data };
    }),
    update: vi.fn(
      async (args: { id: number; data: Record<string, unknown> }) => {
        seen.push(args);
        writes.push({ op: 'update', id: args.id, data: args.data });
        return { id: args.id };
      }
    ),
    delete: vi.fn(async (args: { id: number }) => {
      seen.push(args);
      writes.push({ op: 'delete', id: args.id });
      return { id: args.id };
    })
  };

  return {
    payload: payload as unknown as Payload,
    writes,
    tx,
    seen,
    mocks: payload
  };
};

const options = (dryRun = false) => ({
  tenantSlug: 'acme',
  root,
  manifestFile: 'docs.manifest.json',
  commit: 'abc123',
  fileDates: {} as Record<string, string>,
  dryRun
});

const created = (writes: Written[]) =>
  writes.filter((w) => w.op === 'create').map((w) => w.data ?? {});

/** What the database would hand back for the docs a run created. */
const stored = (writes: Written[], commit = 'abc123'): Array<Partial<Doc>> =>
  created(writes).map(
    (data, i) =>
      shuffle({
        ...data,
        id: 1001 + i,
        parent: data['parent'] === null ? null : { id: data['parent'] },
        source: { ...(data['source'] as object), commit }
      }) as Partial<Doc>
  );

describe('importDocs', () => {
  beforeEach(() => {
    ensureMedia.mockClear();
    findMediaId.mockClear();
    convertMarkdownToLexical.mockClear();
  });

  it('refuses an unknown tenant', async () => {
    const { payload, mocks } = fakePayload();
    mocks.find.mockResolvedValueOnce({ docs: [] });
    await expect(importDocs(payload, options())).rejects.toThrow(
      "Tenant 'acme' does not exist"
    );
  });

  it('creates every doc, sections before children', async () => {
    const { payload, writes, tx, seen } = fakePayload();
    const report = await importDocs(payload, options());

    expect(report.dryRun).toBe(false);
    expect(report.outcomes.map((o) => [o.path, o.action])).toEqual([
      ['start', 'created'],
      ['start/intro', 'created'],
      ['packages', 'created'],
      ['packages/notes', 'created']
    ]);
    expect(tx).toEqual(['commit']);

    const docs = created(writes);
    expect(docs.map((d) => d['path'])).toEqual([
      'start',
      'start/intro',
      'packages',
      'packages/notes'
    ]);
    expect(docs[0]?.['parent']).toBeNull();
    expect(docs[1]?.['parent']).toBe(1001);
    expect(docs[3]?.['parent']).toBe(1003);
    for (const doc of docs) {
      expect(doc['visibility']).toBe(DOCS_VISIBILITY);
      expect(doc['tenant']).toBe(7);
      expect(doc['_status']).toBe('published');
      expect(doc['source']).toMatchObject({ commit: 'abc123' });
    }
    expect(docs[0]?.['source']).toEqual({
      path: 'README.md',
      commit: 'abc123',
      committedAt: null
    });
    expect(docs[2]?.['source']).toEqual({
      path: 'docs.manifest.json#packages',
      commit: 'abc123',
      committedAt: null
    });
    expect(docs[2]?.['markdown']).toBeNull();
    expect(
      seen.filter((s) => 'draft' in s).every((s) => s['draft'] === false)
    ).toBe(true);
    expect(
      seen.filter((s) => 'req' in s).every((s) => s['overrideAccess'] === true)
    ).toBe(true);
  });

  it('builds code, mermaid, alert and image blocks', async () => {
    const { payload, writes } = fakePayload();
    const report = await importDocs(payload, options());
    type Block = {
      type: string;
      fields: Record<string, unknown> & {
        content: { root: { type: string } };
        code: string;
      };
    };
    const intro = created(writes)[1] as {
      content: { root: { children: Block[] } };
    };
    const blocks = intro.content.root.children.filter(
      (c) => c.type === 'block'
    );

    expect(blocks.map((b) => b.fields['blockType'])).toEqual([
      'code',
      'mermaid',
      'alert',
      'image'
    ]);
    expect(blocks[0].fields).toMatchObject({
      language: 'shell',
      code: 'pnpm install'
    });
    expect(blocks[1].fields.code).toContain('A --> B');
    expect(blocks[2].fields).toMatchObject({ kind: 'tip' });
    expect(blocks[2].fields.content.root.type).toBe('root');
    const converted = convertMarkdownToLexical.mock.calls;
    expect(
      converted.filter(([, , config]) => config === alertConfig)
    ).toHaveLength(1);
    expect(
      converted.every(
        ([, , config]) => config === alertConfig || config === editorConfig
      )
    ).toBe(true);
    expect(blocks[3].fields).toMatchObject({ media: 501 });
    expect(blocks[3]?.fields['id']).toMatch(/^[0-9a-f]{24}$/);
    expect(blocks[0]).toMatchObject({ version: 2, format: '' });
    expect(report.media).toEqual([
      {
        filename: expect.stringMatching(/^docs-[0-9a-f]{8}-pic\.png$/),
        action: 'uploaded'
      }
    ]);
    expect(ensureMedia).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ alt: 'Diagram', external: false, tenant: 7 }),
      { locale: 'en', transactionID: 'tx-1' }
    );
  });

  it('gives the same block ids on every run', async () => {
    const ids = async () => {
      const { payload, writes } = fakePayload();
      await importDocs(payload, options());
      return JSON.stringify(created(writes).map((d) => d['content']));
    };
    expect(await ids()).toBe(await ids());
  });

  it('reports unchanged and writes nothing when the stored docs match', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());

    const second = fakePayload(stored(first.writes));
    const report = await importDocs(second.payload, options());

    expect(report.outcomes.map((o) => o.action)).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
      'unchanged'
    ]);
    expect(second.writes).toEqual([]);
    expect(second.tx).toEqual(['commit']);
  });

  it('updates a changed doc with the new commit', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());
    const docs = stored(first.writes, 'old');
    const target = docs.find((d) => d.path === 'packages/notes');
    if (target) {
      target.markdown = '# Notes\n\nOlder notes.\n';
      target.content = { root: { type: 'root', children: [] } } as never;
    }

    const second = fakePayload(docs);
    const report = await importDocs(second.payload, options());
    const updated = report.outcomes.filter((o) => o.action === 'updated');

    expect(updated).toHaveLength(1);
    expect(updated[0]?.changes).toEqual(
      expect.arrayContaining(['markdown', 'content'])
    );
    const write = second.writes.find((w) => w.op === 'update');
    expect(write?.data?.['source']).toEqual({
      path: 'guide/notes.md',
      commit: 'abc123',
      committedAt: null
    });
    expect(Object.keys(write?.data ?? {}).sort()).toEqual([
      'content',
      'markdown',
      'source'
    ]);
  });

  it('publishes a stored draft with the same content', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());
    const docs = stored(first.writes).map((doc) =>
      doc.path === 'start/intro' ? { ...doc, _status: 'draft' as const } : doc
    );

    const second = fakePayload(docs);
    const report = await importDocs(second.payload, options());

    expect(report.outcomes.map((o) => [o.path, o.action, o.changes])).toEqual([
      ['start', 'unchanged', undefined],
      ['start/intro', 'updated', ['_status']],
      ['packages', 'unchanged', undefined],
      ['packages/notes', 'unchanged', undefined]
    ]);
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]?.data).toEqual({
      _status: 'published',
      source: { path: expect.any(String), commit: 'abc123', committedAt: null }
    });
  });

  it('sets source.committedAt from the file dates', async () => {
    const { payload, writes } = fakePayload();
    await importDocs(payload, {
      ...options(),
      fileDates: {
        'README.md': '2026-12-01T10:00:00+01:00',
        'guide/notes.md': '2026-12-05T08:00:00.000Z'
      }
    });

    const docs = created(writes);
    expect(
      docs.map((d) => (d['source'] as Doc['source'])?.committedAt)
    ).toEqual([
      '2026-12-01T09:00:00.000Z',
      null,
      '2026-12-05T08:00:00.000Z',
      '2026-12-05T08:00:00.000Z'
    ]);
    expect(docs.every((d) => !('committedAt' in d))).toBe(true);
  });

  it('writes a changed date inside source only', async () => {
    const dates = { 'README.md': '2026-12-01T10:00:00+01:00' };
    const first = fakePayload();
    await importDocs(first.payload, { ...options(), fileDates: dates });

    const second = fakePayload(stored(first.writes));
    const report = await importDocs(second.payload, {
      ...options(),
      fileDates: { 'README.md': '2026-12-02T10:00:00+01:00' }
    });

    expect(report.outcomes.map((o) => [o.path, o.action, o.changes])).toEqual([
      ['start', 'updated', ['committedAt']],
      ['start/intro', 'unchanged', undefined],
      ['packages', 'unchanged', undefined],
      ['packages/notes', 'unchanged', undefined]
    ]);
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]?.data).toEqual({
      source: {
        path: 'README.md',
        commit: 'abc123',
        committedAt: '2026-12-02T09:00:00.000Z'
      }
    });
  });

  it('deletes a stale imported doc', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());
    const docs = [
      ...stored(first.writes),
      {
        id: 9,
        path: 'gone',
        title: 'Gone',
        source: { path: 'old.md', commit: 'x' }
      } as Partial<Doc>
    ];

    const second = fakePayload(docs);
    const report = await importDocs(second.payload, options());

    expect(report.outcomes[0]).toMatchObject({
      path: 'gone',
      action: 'deleted'
    });
    expect(second.writes).toEqual([{ op: 'delete', id: 9 }]);
  });

  it('deletes a stale doc before it creates one', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());
    const [start, ...rest] = stored(first.writes);
    const docs = [
      ...rest,
      {
        id: 9,
        path: 'gone',
        title: 'Gone',
        source: { path: 'old.md', commit: 'x' }
      } as Partial<Doc>
    ];

    const second = fakePayload(docs);
    const report = await importDocs(second.payload, options());

    expect(start?.path).toBe('start');
    expect(second.writes.map((w) => w.op)).toEqual(['delete', 'create']);
    expect(report.outcomes[0]).toMatchObject({ action: 'deleted' });
  });

  it('warns and skips an image that fails to upload, then commits', async () => {
    ensureMedia.mockRejectedValueOnce(new Error('S3 is down'));
    const { payload, writes, tx } = fakePayload();
    const report = await importDocs(payload, options());

    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        message: expect.stringMatching(
          /image '.*pic\.png' could not be uploaded: S3 is down$/
        )
      })
    );
    const intro = created(writes)[1] as {
      content: {
        root: { children: Array<{ fields?: { blockType: string } }> };
      };
    };
    expect(
      intro.content.root.children.map((c) => c.fields?.blockType)
    ).not.toContain('image');
    expect(report.media).toEqual([]);
    expect(tx).toEqual(['commit']);
  });

  it('rolls back on a conflict with a hand-written doc', async () => {
    const { payload, writes, tx } = fakePayload([
      { id: 5, path: 'start', title: 'Mine', source: {} } as Partial<Doc>
    ]);
    const report = await importDocs(payload, options());

    expect(report.dryRun).toBe(true);
    expect(report.outcomes[0]?.action).toBe('conflict');
    expect(created(writes).map((d) => d['path'])).not.toContain('start');
    expect(tx).toEqual(['rollback']);
  });

  it('rolls back a dry run without creating media', async () => {
    const { payload, tx } = fakePayload();
    const report = await importDocs(payload, options(true));

    expect(report.dryRun).toBe(true);
    expect(tx).toEqual(['rollback']);
    expect(ensureMedia).not.toHaveBeenCalled();
    expect(findMediaId).toHaveBeenCalledTimes(1);
    expect(report.media).toEqual([
      { filename: expect.stringMatching(/pic\.png$/), action: 'would-upload' }
    ]);
  });

  it('rolls back and rethrows when a write fails', async () => {
    const { payload, tx, mocks } = fakePayload();
    mocks.create.mockRejectedValueOnce(new Error('boom'));
    await expect(importDocs(payload, options())).rejects.toThrow('boom');
    expect(tx).toEqual(['rollback']);
  });

  it('names the file when a create fails', async () => {
    const { payload, tx, mocks } = fakePayload();
    mocks.create.mockRejectedValueOnce(new Error('Markdown is invalid'));
    await expect(importDocs(payload, options())).rejects.toThrow(
      'Import of README.md failed: Markdown is invalid'
    );
    expect(tx).toEqual(['rollback']);
  });

  it('names the file when an update fails', async () => {
    const first = fakePayload();
    await importDocs(first.payload, options());
    const docs = stored(first.writes, 'old');
    const target = docs.find((d) => d.path === 'packages/notes');
    if (target) {
      target.markdown = '# Notes\n\nOlder notes.\n';
    }

    const second = fakePayload(docs);
    second.mocks.update.mockRejectedValueOnce(new Error('Markdown is invalid'));
    await expect(importDocs(second.payload, options())).rejects.toThrow(
      'Import of guide/notes.md failed: Markdown is invalid'
    );
    expect(second.tx).toEqual(['rollback']);
  });
});
