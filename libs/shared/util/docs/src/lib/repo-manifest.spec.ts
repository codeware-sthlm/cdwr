import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { readManifest } from './manifest';
import { planDocs } from './plan-docs';

// libs/shared/util/docs/src/lib -> repo root
const root = resolve(import.meta.dirname, '../../../../../..');

describe('docs.manifest.json', () => {
  it('is valid and plans without duplicate paths or files', async () => {
    const manifest = await readManifest(root);
    expect(() => planDocs(manifest)).not.toThrow();
  });

  it('lists only files that exist', async () => {
    const manifest = await readManifest(root);
    const missing = manifest.sections
      .flatMap((section) => [
        ...(section.index ? [section.index] : []),
        ...(section.intro ? [section.intro] : []),
        ...section.docs.map((doc) => doc.file)
      ])
      .filter((file) => !existsSync(resolve(root, file)));
    expect(missing).toEqual([]);
  });
});
