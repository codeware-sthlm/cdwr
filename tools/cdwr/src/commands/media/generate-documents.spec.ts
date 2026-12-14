import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

import command, { BUNDLED_MEDIA_DIR } from './generate-documents';
import { DOCUMENT_SETS } from './showcase-documents';
import { renderPdf } from './showcase-documents/render-pdf';

describe('media generate-documents', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cdwr-documents-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('renders every document of the set into the bundled media folder', async () => {
    const stdout: string[] = [];
    const exit = await runCommand({
      name: 'media generate-documents',
      command,
      argv: ['--set', 'association', '--json'],
      root,
      env: {},
      prefs: memoryPrefs(),
      interactive: false,
      ui: fakeUi([], false),
      history: () => undefined,
      stdout: (text) => stdout.push(text)
    });

    expect(exit).toBe(0);
    const { result } = JSON.parse(stdout[0] ?? '') as { result: string[] };
    const { header, documents } = DOCUMENT_SETS.association;
    expect(result).toEqual(
      documents.map((doc) => `${BUNDLED_MEDIA_DIR}/${doc.filename}`)
    );
    for (const doc of documents) {
      const file = readFileSync(join(root, BUNDLED_MEDIA_DIR, doc.filename));
      expect(file.equals(renderPdf({ header, ...doc }))).toBe(true);
    }
  });

  it('matches the PDFs committed beside the seed, so a changed text was rerun', () => {
    const repo = join(import.meta.dirname, '../../../../..');
    const { header, documents } = DOCUMENT_SETS.association;
    for (const doc of documents) {
      const committed = readFileSync(
        join(repo, BUNDLED_MEDIA_DIR, doc.filename)
      );
      expect(
        committed.equals(renderPdf({ header, ...doc })),
        `${doc.filename} is stale: run pnpm cdwr media generate-documents`
      ).toBe(true);
    }
  });
});
