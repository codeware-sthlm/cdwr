import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';

import {
  DOCUMENT_SETS,
  DOCUMENT_SET_NAMES,
  type DocumentSetName
} from './showcase-documents';
import { renderPdf } from './showcase-documents/render-pdf';

/** Where a showcase's own media ships, beside the site definitions */
export const BUNDLED_MEDIA_DIR = 'libs/shared/util/seed/src/lib/bundled/media';

export default defineCommand({
  summary: 'Render showcase documents to PDF',
  description:
    "Renders a set's documents from showcase-documents to PDF, into the seed's bundled media. A changed text is a rerun; the files are committed with it.",
  danger: 'mutate',
  // It writes files in the checkout and nothing else, which git shows and undoes
  confirm: 'never',
  inputs: {
    set: input.select<DocumentSetName>({
      prompt: 'Which set?',
      description: 'Showcase whose documents to render',
      short: 'S',
      initial: 'association',
      choices: () => DOCUMENT_SET_NAMES.map((value) => ({ value }))
    })
  },

  async plan(ctx, { set }) {
    const { header, documents } = DOCUMENT_SETS[set];
    const dir = join(ctx.root, BUNDLED_MEDIA_DIR);

    return {
      steps: documents.map(
        (doc) =>
          `Render ${doc.filename} (${doc.title}) into ${BUNDLED_MEDIA_DIR}`
      ),
      data: { header, documents, dir }
    };
  },

  async apply(ctx, { header, documents, dir }) {
    mkdirSync(dir, { recursive: true });

    const files: Array<string> = [];
    for (const doc of documents) {
      const target = join(dir, doc.filename);
      writeFileSync(target, renderPdf({ header, ...doc }));
      files.push(relative(ctx.root, target));
    }

    return {
      summary: `Rendered ${files.length} document(s) into ${BUNDLED_MEDIA_DIR}`,
      next: [
        "A new file also goes in BUNDLED_MEDIA and the showcase's media list. Upload it to SEED_DATA_URL before a deploy that uses it."
      ],
      json: files
    };
  }
});
