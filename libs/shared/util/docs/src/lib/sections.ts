import type { DocsIndexItem, DocsTreeNode } from './tree';

/**
 * The section of every doc in the tree, by path: the title of the root doc it
 * sits under, a root doc being its own section.
 *
 * A plain object so a server component can hand it to a client one.
 */
export const docsSections = <T extends DocsIndexItem>(
  tree: Array<DocsTreeNode<T>>
): Record<string, string> => {
  const sections: Record<string, string> = {};

  const assign = (nodes: Array<DocsTreeNode<T>>, section: string) => {
    for (const node of nodes) {
      sections[node.path] = section;
      assign(node.children, section);
    }
  };

  for (const root of tree) {
    sections[root.path] = root.title;
    assign(root.children, root.title);
  }

  return sections;
};

export type SectionGroup<T> = {
  /** `null` for results whose doc has no known section */
  section: string | null;
  results: Array<T>;
};

/**
 * Groups search results by section.
 *
 * Groups come in the order of their best ranked result, and results keep their
 * rank within a group. Results without a section make the last group.
 */
export const groupBySection = <T extends { path: string }>(
  results: Array<T>,
  sections: Record<string, string>
): Array<SectionGroup<T>> => {
  const groups = new Map<string | null, Array<T>>();

  for (const result of results) {
    const section = sections[result.path] ?? null;
    groups.set(section, [...(groups.get(section) ?? []), result]);
  }

  const unsectioned = groups.get(null);
  groups.delete(null);

  return [
    ...[...groups].map(([section, items]) => ({ section, results: items })),
    ...(unsectioned ? [{ section: null, results: unsectioned }] : [])
  ];
};
