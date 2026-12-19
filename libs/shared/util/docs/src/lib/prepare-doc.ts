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
  /** The intro file of a generated page; relative images resolve against it */
  intro?: string;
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

/** The pipeline every doc body goes through, whichever file it comes from. */
const prepareBody = (raw: string, file: string, ctx: PrepareContext) => {
  const { frontmatter, body } = splitFrontmatter(raw);
  const extracted = extractTitle(stripHtml(dropContentsLists(body)));
  const links = rewriteLinks(extracted.body, { file, ...ctx });

  return {
    title: extracted.title,
    frontmatterName: frontmatter?.['name'],
    markdown: links.markdown,
    warnings: links.warnings
  };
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

  const body = prepareBody(raw, file, ctx);

  return {
    path: planned.path,
    parentPath: planned.parentPath,
    order: planned.order,
    title:
      planned.title ??
      body.title ??
      body.frontmatterName ??
      humaniseFilename(file),
    file,
    markdown: raw,
    segments: segmentMarkdown(body.markdown),
    warnings: body.warnings
  };
};

const escapeLinkText = (text: string): string =>
  text.replace(/[\\[\]]/g, (char) => `\\${char}`);

export type GeneratedIntro = {
  /** The intro file as read */
  raw: string;
  ctx: PrepareContext;
};

/**
 * A section without an index file gets a page that lists its children, under
 * the intro text when the section names one. Children are listed by their
 * resolved title, falling back to the manifest title and then the path.
 */
export const prepareGeneratedDoc = (
  planned: PlannedDoc,
  titleByPath: ReadonlyMap<string, string>,
  intro?: GeneratedIntro
): PreparedDoc => {
  const { generated } = planned;
  if (!generated) {
    throw new Error(`Planned doc '${planned.path}' has nothing to generate`);
  }
  if (generated.intro && !intro) {
    throw new Error(
      `Planned doc '${planned.path}' names intro '${generated.intro}' but none was given`
    );
  }
  const list = generated.children
    .map(
      (child) =>
        `- [${escapeLinkText(titleByPath.get(child.path) ?? child.title ?? child.path)}](${docsUrl(child.path)})`
    )
    .join('\n');
  const body =
    generated.intro && intro
      ? prepareBody(intro.raw, generated.intro, intro.ctx)
      : undefined;
  const markdown = [body?.markdown.trim(), list]
    .filter((part) => part)
    .join('\n\n');

  return {
    path: planned.path,
    parentPath: planned.parentPath,
    order: planned.order,
    title: generated.title,
    ...(generated.intro && intro ? { intro: generated.intro } : {}),
    segments: segmentMarkdown(markdown),
    warnings: body?.warnings ?? []
  };
};
