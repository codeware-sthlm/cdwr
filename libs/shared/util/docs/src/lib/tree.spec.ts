import {
  type DocsIndexItem,
  buildDocsTree,
  docsBreadcrumbs,
  docsNeighbours,
  flattenDocsTree
} from './tree';

type Doc = DocsIndexItem & { visibility?: 'public' | 'members' };

const doc = (
  id: number,
  title: string,
  parent: number | null = null,
  order: number | null = null,
  visibility: Doc['visibility'] = 'public'
): Doc => ({ id, title, path: title.toLowerCase(), parent, order, visibility });

const paths = (nodes: Array<{ path: string }>) => nodes.map((n) => n.path);

describe('buildDocsTree', () => {
  it('sorts siblings by order, then title, with no order last', () => {
    const tree = buildDocsTree([
      doc(1, 'Zed'),
      doc(2, 'Beta', null, 2),
      doc(3, 'Alpha'),
      doc(4, 'Gamma', null, 1)
    ]);
    expect(paths(tree)).toEqual(['gamma', 'beta', 'alpha', 'zed']);
  });

  it('nests children under their parent', () => {
    const tree = buildDocsTree([doc(1, 'A'), doc(2, 'B', 1), doc(3, 'C', 2)]);
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].children[0].path).toBe('c');
  });

  it('leaves out a doc whose parent is missing, with its subtree', () => {
    const tree = buildDocsTree([doc(1, 'A'), doc(3, 'C', 2), doc(4, 'D', 3)]);
    expect(paths(flattenDocsTree(tree))).toEqual(['a']);
  });

  it('leaves out a two-doc cycle and a self-parent', () => {
    const tree = buildDocsTree([
      doc(1, 'A'),
      doc(2, 'B', 3),
      doc(3, 'C', 2),
      doc(4, 'D', 4),
      doc(5, 'E', 4)
    ]);
    expect(paths(flattenDocsTree(tree))).toEqual(['a']);
  });
});

describe('flattenDocsTree', () => {
  it('lists depth-first in tree order', () => {
    const tree = buildDocsTree([
      doc(1, 'A', null, 1),
      doc(2, 'B', null, 2),
      doc(3, 'A1', 1),
      doc(4, 'A2', 1)
    ]);
    expect(paths(flattenDocsTree(tree))).toEqual(['a', 'a1', 'a2', 'b']);
  });
});

describe('docsNeighbours and docsBreadcrumbs', () => {
  const tree = buildDocsTree([
    doc(1, 'A', null, 1),
    doc(2, 'B', null, 2),
    doc(3, 'A1', 1)
  ]);

  it('finds previous and next in tree order', () => {
    const { previous, next } = docsNeighbours(tree, 'a1');
    expect(previous?.path).toBe('a');
    expect(next?.path).toBe('b');
  });

  it('has no neighbour past the ends or for an unknown path', () => {
    expect(docsNeighbours(tree, 'a').previous).toBeUndefined();
    expect(docsNeighbours(tree, 'b').next).toBeUndefined();
    expect(docsNeighbours(tree, 'nope')).toEqual({});
  });

  it('lists ancestors down to the doc', () => {
    expect(paths(docsBreadcrumbs(tree, 'a1'))).toEqual(['a', 'a1']);
    expect(docsBreadcrumbs(tree, 'nope')).toEqual([]);
  });
});

describe('index as a visitor gets it', () => {
  const full: Array<Doc> = [
    doc(1, 'Intro', null, 1),
    doc(2, 'Secret', null, 2, 'members'),
    doc(3, 'Secret child', 2, 1),
    doc(4, 'Outro', null, 3)
  ];

  // The server read drops members docs for a visitor
  const visitorIndex = full.filter((d) => d.visibility !== 'members');

  it('has no trace of a members doc or its public child', () => {
    const tree = buildDocsTree(visitorIndex);
    expect(paths(flattenDocsTree(tree))).toEqual(['intro', 'outro']);
    expect(docsBreadcrumbs(tree, 'secret child')).toEqual([]);
  });

  it('links the public docs around it to each other', () => {
    const tree = buildDocsTree(visitorIndex);
    expect(docsNeighbours(tree, 'intro').next?.path).toBe('outro');
    expect(docsNeighbours(tree, 'outro').previous?.path).toBe('intro');
  });
});
