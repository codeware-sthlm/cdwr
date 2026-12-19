import { posix } from 'node:path';

import { dropContentsLists } from './markdown/contents';
import { splitFrontmatter } from './markdown/frontmatter';
import { stripHtml } from './markdown/html';
import { rewriteLinks } from './markdown/links';
import { type Segment, segmentMarkdown } from './markdown/segments';
import { extractTitle } from './markdown/title';
import type { PlannedDoc } from './plan-docs';
import { docsUrl } from './urls';

export type PreparedDoc = {
  path: string;
  parentPath?: string;
  order: number;
  title: string;
  file?: string;
  /** The raw file as read, for the hidden markdown field */
  markdown?: string;
  segments: Segment[];
  warnings: string[];
};

export type PrepareContext = {
  docPathByFile: ReadonlyMap<string, string>;
  exists: (repoPath: string) => boolean;
};

/**
 * `guide/getting-started.md` becomes `Getting started`; a README or SKILL
 * takes its folder's name.
 */
export const humaniseFilename = (file: string): string => {
  const base = posix.basename(file, posix.extname(file));
  const name = /^(readme|skill)$/i.test(base)
    ? posix.basename(posix.dirname(file))
    : base;
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const prepareDoc = (
  planned: PlannedDoc,
  raw: string,
  ctx: PrepareContext
): PreparedDoc => {
  const { file } = planned;
  if (!file) {
    throw new Error(`Planned doc '${planned.path}' has no file`);
  }

  const { frontmatter, body } = splitFrontmatter(raw);
  const extracted = extractTitle(stripHtml(dropContentsLists(body)));
  const links = rewriteLinks(extracted.body, { file, ...ctx });

  return {
    path: planned.path,
    parentPath: planned.parentPath,
    order: planned.order,
    title:
      planned.title ??
      extracted.title ??
      frontmatter?.['name'] ??
      humaniseFilename(file),
    file,
    markdown: raw,
    segments: segmentMarkdown(links.markdown),
    warnings: links.warnings
  };
};

/** A section without an index file gets a page that lists its children. */
export const prepareGeneratedDoc = (planned: PlannedDoc): PreparedDoc => {
  const { generated } = planned;
  if (!generated) {
    throw new Error(`Planned doc '${planned.path}' has nothing to generate`);
  }
  const markdown = generated.children
    .map((child) => `- [${child.title ?? child.path}](${docsUrl(child.path)})`)
    .join('\n');

  return {
    path: planned.path,
    parentPath: planned.parentPath,
    order: planned.order,
    title: generated.title,
    segments: markdown ? [{ kind: 'markdown', markdown }] : [],
    warnings: []
  };
};
