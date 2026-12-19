import { type DocsManifest, readManifest } from './manifest';
import { defaultDocPath, docPathByFile, planDocs } from './plan-docs';

describe('defaultDocPath', () => {
  it.each([
    ['guide/Getting_Started.md', 'getting-started'],
    ['apps/cms/README.md', 'cms'],
    ['.claude/skills/Work-Queue/SKILL.md', 'work-queue'],
    ['tools/Readme.md', 'tools'],
    ['README.md', 'readme'],
    ['SKILL.md', 'skill'],
    ['a/Mixed Case (v2).md', 'mixed-case-v2']
  ])('%s -> %s', (file, expected) => {
    expect(defaultDocPath(file)).toBe(expected);
  });
});

describe('planDocs', () => {
  it('plans paths, order and parents for the fixture', async () => {
    const manifest = await readManifest(
      `${import.meta.dirname}/__fixtures__/repo`
    );
    const planned = planDocs(manifest);

    expect(planned.map((d) => [d.path, d.parentPath, d.order])).toEqual([
      ['start', undefined, 1],
      ['start/intro', 'start', 1],
      ['start/more-details', 'start', 2],
      ['other', undefined, 2],
      ['other/notes', 'other', 1]
    ]);
    expect(planned[0]).toMatchObject({ file: 'README.md', title: 'Start' });
    expect(planned[0]?.generated).toBeUndefined();
    expect(planned[2]).toMatchObject({
      title: 'More details',
      file: 'guide/details.md'
    });
    expect(planned[3]?.file).toBeUndefined();
    expect(planned[3]?.generated).toEqual({
      title: 'Other',
      children: [
        { title: undefined, path: 'other/notes', file: 'other/notes.md' }
      ]
    });
    expect(docPathByFile(planned).get('guide/intro.md')).toBe('start/intro');
  });

  it('throws on a duplicate path', () => {
    const manifest: DocsManifest = {
      sections: [
        {
          title: 'A',
          path: 'a',
          docs: [
            { file: 'x/one.md', path: 'same' },
            { file: 'y/two.md', path: 'same' }
          ]
        }
      ]
    };
    expect(() => planDocs(manifest)).toThrow(/duplicate path: a\/same/);
  });

  it('throws on a duplicate file', () => {
    const manifest: DocsManifest = {
      sections: [
        { title: 'A', path: 'a', docs: [{ file: 'x.md' }] },
        { title: 'B', path: 'b', docs: [{ file: 'x.md' }] }
      ]
    };
    expect(() => planDocs(manifest)).toThrow(/duplicate file: x\.md/);
  });

  it('carries a section intro without making it the page file', () => {
    const planned = planDocs({
      sections: [
        { title: 'A', path: 'a', intro: 'a/intro.md', docs: [{ file: 'x.md' }] }
      ]
    });

    expect(planned[0]?.file).toBeUndefined();
    expect(planned[0]?.generated).toEqual({
      title: 'A',
      intro: 'a/intro.md',
      children: [{ title: undefined, path: 'a/x', file: 'x.md' }]
    });
    expect(docPathByFile(planned).get('a/intro.md')).toBe('a');
  });

  it('throws when an intro is also a doc file', () => {
    const manifest: DocsManifest = {
      sections: [
        { title: 'A', path: 'a', intro: 'x.md', docs: [{ file: 'x.md' }] }
      ]
    };
    expect(() => planDocs(manifest)).toThrow(/duplicate file: x\.md/);
  });

  it('throws on a path that is not a slug', () => {
    const manifest: DocsManifest = {
      sections: [{ title: 'A', path: 'a', docs: [{ file: 'x/_.md' }] }]
    };
    expect(() => planDocs(manifest)).toThrow(
      'Docs manifest plans an invalid path: a/ (x/_.md)'
    );
  });
});
