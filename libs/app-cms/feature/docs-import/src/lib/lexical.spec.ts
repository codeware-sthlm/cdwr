import { join } from 'node:path';

import type { PreparedDoc } from '@codeware/shared/util/docs';
import type { Payload } from 'payload';

import { type LexicalContext, segmentsToLexical } from './lexical';

vi.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical: vi.fn()
}));
const { ensureMedia } = vi.hoisted(() => ({
  ensureMedia: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    id: 1
  }))
}));
vi.mock('@codeware/app-cms/feature/seed', () => ({
  ensureMedia,
  findMediaId: vi.fn(async () => undefined)
}));

// The fixture's assets folder sits one level above this root
const root = join(import.meta.dirname, '__fixtures__', 'repo', 'guide');

const update = vi.fn(
  async (
    ..._args: unknown[]
  ): Promise<{
    docs: unknown[];
    errors: Array<{ message: string }>;
  }> => ({ docs: [], errors: [] })
);

const run = (src: string, doc: Partial<PreparedDoc> = { file: 'intro.md' }) => {
  const ctx = {
    payload: {
      config: { localization: false },
      update
    } as unknown as Payload,
    editorConfig: {},
    alertEditorConfig: {},
    tenantId: 7,
    root,
    dryRun: false,
    transactionID: 'tx',
    media: []
  } as unknown as LexicalContext;
  const prepared = {
    path: 'guide/intro',
    ...doc,
    segments: [{ kind: 'image', src, alt: 'pic' }]
  } as unknown as PreparedDoc;
  return segmentsToLexical(ctx, prepared);
};

describe('segmentsToLexical image visibility', () => {
  beforeEach(() => {
    ensureMedia.mockClear();
    update.mockClear();
  });

  it('uploads a new image as not external', async () => {
    await run('../intro.md', { intro: 'sub/intro.md' });

    expect(ensureMedia).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ external: false }),
      expect.anything()
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('turns off external on an existing image', async () => {
    ensureMedia.mockResolvedValueOnce(42);
    await run('../intro.md', { intro: 'sub/intro.md' });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'media',
        data: { external: false },
        overrideAccess: true,
        req: { transactionID: 'tx' }
      })
    );
  });

  it('warns and adds no block when the image cannot be made private', async () => {
    ensureMedia.mockResolvedValueOnce(42);
    update.mockResolvedValueOnce({ docs: [], errors: [{ message: 'nope' }] });
    const { content, warnings } = await run('../intro.md', {
      intro: 'sub/intro.md'
    });

    expect(warnings).toEqual([
      expect.stringContaining('could not be uploaded: nope')
    ]);
    expect(content.root.children).toEqual([]);
  });
});

describe('segmentsToLexical image paths', () => {
  it.each(['../assets/pic.png', '../../secrets/pic.png', '/etc/hosts'])(
    'warns and adds no block for %s outside the repo',
    async (src) => {
      const { content, warnings } = await run(src);

      expect(warnings).toEqual([`intro.md: image '${src}' not found`]);
      expect(content.root.children).toEqual([]);
    }
  );

  it('resolves images against the intro file of a generated page', async () => {
    // `sub/../intro.md` exists under the root, `../intro.md` alone does not
    const found = await run('../intro.md', { intro: 'sub/intro.md' });
    expect(found.warnings).toEqual([]);
    expect(found.content.root.children).toHaveLength(1);

    const missing = await run('nope.png', { intro: 'sub/intro.md' });
    expect(missing.warnings).toEqual([
      "sub/intro.md: image 'nope.png' not found"
    ]);
  });
});
