import { docsSections, groupBySection } from './sections';
import { type DocsIndexItem, buildDocsTree } from './tree';

const doc = (
  id: number,
  title: string,
  parent: number | null = null
): DocsIndexItem => ({ id, title, path: title.toLowerCase(), parent });

describe('docsSections', () => {
  it('puts every doc in the section of its root doc', () => {
    const tree = buildDocsTree([
      doc(1, 'Platform'),
      doc(2, 'Cms', 1),
      doc(3, 'Permissions', 2),
      doc(4, 'Tooling'),
      doc(5, 'Cdwr', 4)
    ]);

    expect(docsSections(tree)).toEqual({
      platform: 'Platform',
      cms: 'Platform',
      permissions: 'Platform',
      tooling: 'Tooling',
      cdwr: 'Tooling'
    });
  });

  it('is empty without docs', () => {
    expect(docsSections([])).toEqual({});
  });
});

describe('groupBySection', () => {
  const sections = {
    a1: 'Platform',
    a2: 'Platform',
    b1: 'Tooling'
  };
  const hit = (path: string) => ({ path });

  it.each([
    {
      name: 'groups by section, ordered by the best ranked result',
      paths: ['b1', 'a1', 'a2'],
      expected: [
        { section: 'Tooling', paths: ['b1'] },
        { section: 'Platform', paths: ['a1', 'a2'] }
      ]
    },
    {
      name: 'keeps rank within a group',
      paths: ['a2', 'b1', 'a1'],
      expected: [
        { section: 'Platform', paths: ['a2', 'a1'] },
        { section: 'Tooling', paths: ['b1'] }
      ]
    },
    {
      name: 'puts results without a section last',
      paths: ['x1', 'b1', 'x2'],
      expected: [
        { section: 'Tooling', paths: ['b1'] },
        { section: null, paths: ['x1', 'x2'] }
      ]
    },
    { name: 'gives no group for no results', paths: [], expected: [] }
  ])('$name', ({ paths, expected }) => {
    const groups = groupBySection(paths.map(hit), sections);

    expect(
      groups.map(({ section, results }) => ({
        section,
        paths: results.map((result) => result.path)
      }))
    ).toEqual(expected);
  });
});
