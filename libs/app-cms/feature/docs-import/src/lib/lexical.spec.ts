import { join } from 'node:path';

import type { PreparedDoc } from '@codeware/shared/util/docs';
import type { Payload } from 'payload';

import { type LexicalContext, segmentsToLexical } from './lexical';

vi.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical: vi.fn()
}));
vi.mock('@codeware/app-cms/feature/seed', () => ({
  ensureMedia: vi.fn(async () => ({ id: 1 })),
  findMediaId: vi.fn(async () => undefined)
}));

// The fixture's assets folder sits one level above this root
const root = join(import.meta.dirname, '__fixtures__', 'repo', 'guide');

const run = (src: string) => {
  const ctx = {
    payload: { config: { localization: false } } as unknown as Payload,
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
    file: 'intro.md',
    segments: [{ kind: 'image', src, alt: 'pic' }]
  } as unknown as PreparedDoc;
  return segmentsToLexical(ctx, prepared);
};

describe('segmentsToLexical image paths', () => {
  it.each(['../assets/pic.png', '../../secrets/pic.png', '/etc/hosts'])(
    'warns and adds no block for %s outside the repo',
    async (src) => {
      const { content, warnings } = await run(src);

      expect(warnings).toEqual([`intro.md: image '${src}' not found`]);
      expect(content.root.children).toEqual([]);
    }
  );
});
