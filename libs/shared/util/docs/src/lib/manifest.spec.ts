import { parseManifest, readManifest } from './manifest';

const root = `${import.meta.dirname}/__fixtures__/repo`;

describe('manifest', () => {
  it('reads and parses the fixture manifest', async () => {
    const manifest = await readManifest(root);
    expect(manifest.sections.map((s) => s.path)).toEqual(['start', 'other']);
    expect(manifest.sections[0]?.docs[1]?.path).toBe('more-details');
  });

  it('rejects unknown keys', () => {
    expect(() => parseManifest({ sections: [], extra: 1 })).toThrow(
      /extra|Unrecognized/
    );
  });

  it('lists issues with their path', () => {
    const bad = {
      sections: [
        {
          title: 'A',
          path: 'a',
          docs: [{ file: 'x.md' }, { file: 'y.md' }, { file: 'z.txt' }]
        },
        { title: '', path: 'Bad Path', docs: [] }
      ]
    };
    expect(() => parseManifest(bad)).toThrow(/sections\[0\]\.docs\[2\]\.file:/);
    expect(() => parseManifest(bad)).toThrow(/sections\[1\]\.title:/);
    expect(() => parseManifest(bad)).toThrow(/sections\[1\]\.path:/);
  });

  it.each(['/etc/x.md', '../x.md', 'a/../../x.md'])(
    'refuses the doc file %s',
    (file) => {
      const manifest = {
        sections: [{ title: 'A', path: 'a', docs: [{ file }] }]
      };
      expect(() => parseManifest(manifest)).toThrow(
        /sections\[0\]\.docs\[0\]\.file: must be a relative path inside the repo/
      );
    }
  );

  it('refuses an index file outside the repo', () => {
    const manifest = {
      sections: [{ title: 'A', path: 'a', index: '../x.md', docs: [] }]
    };
    expect(() => parseManifest(manifest)).toThrow(/sections\[0\]\.index:/);
  });

  it('accepts an intro file', () => {
    const manifest = parseManifest({
      sections: [{ title: 'A', path: 'a', intro: 'a/intro.md', docs: [] }]
    });
    expect(manifest.sections[0]?.intro).toBe('a/intro.md');
  });

  it('rejects a section with both index and intro', () => {
    const manifest = {
      sections: [
        { title: 'A', path: 'a', index: 'a.md', intro: 'b.md', docs: [] }
      ]
    };
    expect(() => parseManifest(manifest)).toThrow(
      /sections\[0\]\.intro: a section takes either 'index' or 'intro', not both/
    );
  });

  it.each(['/etc/passwd', '../docs.manifest.json'])(
    'refuses to read the manifest from %s',
    async (file) => {
      await expect(readManifest(root, file)).rejects.toThrow(
        /relative path inside the repo/
      );
    }
  );

  it('reports a wrong root', () => {
    expect(() => parseManifest([])).toThrow(/\(root\)/);
  });
});
