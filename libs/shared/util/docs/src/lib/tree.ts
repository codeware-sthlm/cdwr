/** What the docs navigation needs of a doc; the parent is its id only. */
export type DocsIndexItem = {
  id: number | string;
  title: string;
  path: string;
  parent?: number | string | null;
  order?: number | null;
};

export type DocsTreeNode<T extends DocsIndexItem = DocsIndexItem> = T & {
  children: Array<DocsTreeNode<T>>;
};

const compare = (a: DocsIndexItem, b: DocsIndexItem): number => {
  const ao = a.order ?? Number.POSITIVE_INFINITY;
  const bo = b.order ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao < bo ? -1 : 1;
  return a.title.localeCompare(b.title);
};

/**
 * Nests docs by parent, siblings by `order` then `title`.
 *
 * A doc whose parent is not in the list is left out with its subtree, and so
 * is any parent cycle, as none of it reaches a root.
 */
export const buildDocsTree = <T extends DocsIndexItem>(
  docs: Array<T>
): Array<DocsTreeNode<T>> => {
  const byParent = new Map<number | string | null, Array<T>>();
  for (const doc of docs) {
    const key = doc.parent ?? null;
    byParent.set(key, [...(byParent.get(key) ?? []), doc]);
  }

  const seen = new Set<number | string>();

  const build = (parent: number | string | null): Array<DocsTreeNode<T>> =>
    [...(byParent.get(parent) ?? [])]
      .sort(compare)
      .filter((doc) => !seen.has(doc.id))
      .map((doc) => {
        seen.add(doc.id);
        return { ...doc, children: build(doc.id) };
      });

  return build(null);
};

/** Depth-first pre-order list of the nodes, which is the reading order. */
export const flattenDocsTree = <T extends DocsIndexItem>(
  tree: Array<DocsTreeNode<T>>
): Array<DocsTreeNode<T>> =>
  tree.flatMap((node) => [node, ...flattenDocsTree(node.children)]);

export const docsNeighbours = <T extends DocsIndexItem>(
  tree: Array<DocsTreeNode<T>>,
  path: string
): { previous?: DocsTreeNode<T>; next?: DocsTreeNode<T> } => {
  const flat = flattenDocsTree(tree);
  const index = flat.findIndex((node) => node.path === path);
  if (index < 0) return {};

  return { previous: flat[index - 1], next: flat[index + 1] };
};

/** Ancestors from the root down to and including the doc; empty if unknown. */
export const docsBreadcrumbs = <T extends DocsIndexItem>(
  tree: Array<DocsTreeNode<T>>,
  path: string
): Array<DocsTreeNode<T>> => {
  for (const node of tree) {
    if (node.path === path) return [node];
    const rest = docsBreadcrumbs(node.children, path);
    if (rest.length) return [node, ...rest];
  }
  return [];
};
