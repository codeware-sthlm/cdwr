/** Structural Lexical node, just what the heading helpers read. */
export type HeadingNode = {
  type?: string;
  tag?: string;
  text?: string;
  children?: Array<HeadingNode>;
};

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type DocHeading = {
  level: HeadingLevel;
  text: string;
  id: string;
};

/** Structural Lexical editor state. */
export type HeadingContent = {
  root?: { children?: Array<HeadingNode> };
} | null;

/** Anchor id of a heading, by GitHub's rule (as github-slugger). */
export const headingSlug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');

/** Slugs headings in call order; repeats get `-1`, `-2` and so on. */
export const createHeadingSlugger = (): ((text: string) => string) => {
  const occurrences = new Map<string, number>();

  return (text) => {
    const base = headingSlug(text);
    let slug = base;

    while (occurrences.has(slug)) {
      const count = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, count);
      slug = `${base}-${count}`;
    }
    occurrences.set(slug, 0);

    return slug;
  };
};

/** Plain text of a Lexical node, including all descendants. */
export const headingText = (node: HeadingNode): string =>
  (node.text ?? '') + (node.children ?? []).map(headingText).join('');

/** Every top-level heading in document order, with unique anchor ids. */
export const docHeadings = (
  content: HeadingContent | undefined
): Array<DocHeading> => {
  const slug = createHeadingSlugger();
  const headings: Array<DocHeading> = [];

  for (const node of content?.root?.children ?? []) {
    if (node.type !== 'heading') continue;
    const level = Number(node.tag?.slice(1));
    if (!Number.isInteger(level) || level < 1 || level > 6) continue;

    const text = headingText(node);
    headings.push({ level: level as HeadingLevel, text, id: slug(text) });
  }

  return headings;
};

/** The headings the table of contents lists: levels 2 and 3. */
export const tocHeadings = (
  content: HeadingContent | undefined
): Array<DocHeading> =>
  docHeadings(content).filter((h) => h.level === 2 || h.level === 3);
