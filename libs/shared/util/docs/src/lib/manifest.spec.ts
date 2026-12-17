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

  it('reports a wrong root', () => {
    expect(() => parseManifest([])).toThrow(/\(root\)/);
  });
});
