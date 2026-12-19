import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readManifest } from './manifest';
import { type PlannedDoc, docPathByFile, planDocs } from './plan-docs';
import {
  humaniseFilename,
  prepareDoc,
  prepareGeneratedDoc
} from './prepare-doc';

const root = `${import.meta.dirname}/__fixtures__/repo`;
const read = (file: string) => readFileSync(join(root, file), 'utf-8');

const setup = async () => {
  const planned = planDocs(await readManifest(root));
  const ctx = {
    docPathByFile: docPathByFile(planned),
    exists: (path: string) => existsSync(join(root, path))
  };
  const byPath = (path: string): PlannedDoc => {
    const doc = planned.find((d) => d.path === path);
    if (!doc) {
      throw new Error(path);
    }
    return doc;
  };
  return { ctx, byPath };
};

describe('prepareDoc', () => {
  it('prepares the README: badge header dropped, section title, no warnings', async () => {
    const { ctx, byPath } = await setup();
    const doc = prepareDoc(byPath('start'), read('README.md'), ctx);

    expect(doc.title).toBe('Start');
    expect(doc.markdown).toBe(read('README.md'));
    expect(doc.warnings).toEqual([]);
    expect(doc.segments.map((s) => s.kind)).toEqual([
      'markdown',
      'code',
      'markdown'
    ]);
    expect(JSON.stringify(doc.segments)).not.toContain('<img');
    expect(JSON.stringify(doc.segments)).toContain('(/docs/start/intro)');
  });

  it('prepares the intro with every segment kind', async () => {
    const { ctx, byPath } = await setup();
    const doc = prepareDoc(byPath('start/intro'), read('guide/intro.md'), ctx);

    expect(doc.title).toBe('Getting started');
    expect(doc.parentPath).toBe('start');
    expect(doc.warnings).toEqual([
      "guide/intro.md: link to 'missing.md' leads nowhere"
    ]);
    expect(doc.segments).toEqual([
      {
        kind: 'alert',
        alert: 'tip',
        markdown:
          'Heads up\n\nSee [the setup](/docs/start/more-details#setup) first\nThen continue'
      },
      { kind: 'mermaid', code: 'graph TD\n  A --> B' },
      { kind: 'code', language: 'plaintext', code: 'key = "value"' },
      { kind: 'image', src: '../assets/pic.png', alt: 'Diagram' },
      {
        kind: 'markdown',
        markdown:
          '[Build](https://example.com/build)\n\nSee the [notes](https://github.com/codeware-sthlm/cdwr/blob/main/other/unlisted.md) and the [missing page](missing.md).'
      }
    ]);
  });

  it('follows the title precedence chain', async () => {
    const { ctx } = await setup();
    const planned = (title?: string): PlannedDoc => ({
      path: 'p',
      order: 1,
      file: 'some-file_name.md',
      title
    });
    const frontmatter = '---\nname: From name\n---\n';

    expect(
      prepareDoc(planned('Planned'), `${frontmatter}# H1\n`, ctx).title
    ).toBe('Planned');
    expect(prepareDoc(planned(), `${frontmatter}# H1\n`, ctx).title).toBe('H1');
    expect(prepareDoc(planned(), `${frontmatter}text`, ctx).title).toBe(
      'From name'
    );
    expect(prepareDoc(planned(), 'text', ctx).title).toBe('Some file name');
  });

  it('drops a hand-written contents list', async () => {
    const { ctx } = await setup();
    const raw =
      '# T\n\n## Contents <!-- omit in toc -->\n\n- [A](#a)\n\n## A\n\nBody';
    const doc = prepareDoc({ path: 'p', order: 1, file: 'x.md' }, raw, ctx);
    const text = JSON.stringify(doc.segments);

    expect(text).not.toContain('Contents');
    expect(text).not.toContain('(#a)');
    expect(text).toContain('## A');
  });

  it('throws without a file', async () => {
    const { ctx } = await setup();
    expect(() => prepareDoc({ path: 'p', order: 1 }, '', ctx)).toThrow(
      /no file/
    );
  });
});

describe('prepareGeneratedDoc', () => {
  it('lists the children', async () => {
    const { byPath } = await setup();
    const doc = prepareGeneratedDoc(byPath('other'));

    expect(doc).toEqual({
      path: 'other',
      parentPath: undefined,
      order: 2,
      title: 'Other',
      segments: [
        { kind: 'markdown', markdown: '- [other/notes](/docs/other/notes)' }
      ],
      warnings: []
    });
    expect(doc.markdown).toBeUndefined();
    expect(doc.file).toBeUndefined();
  });
});

describe('humaniseFilename', () => {
  it('spaces separators and capitalises', () => {
    expect(humaniseFilename('a/b/getting-started_now.md')).toBe(
      'Getting started now'
    );
  });

  it('uses the folder name for README and SKILL', () => {
    expect(humaniseFilename('packages/fly-node/README.md')).toBe('Fly node');
    expect(humaniseFilename('.claude/skills/work-queue/SKILL.md')).toBe(
      'Work queue'
    );
  });
});
