import { posix } from 'node:path';

import { type DocsManifest, slugSegmentSchema } from './manifest';

export type PlannedDoc = {
  path: string;
  parentPath?: string;
  order: number;
  title?: string;
  file?: string;
  /** Section without an index file; its page lists the children */
  generated?: {
    title: string;
    children: Array<{ title?: string; path: string; file?: string }>;
    /** File whose text opens the page, above the list */
    intro?: string;
  };
};

/**
 * Docs path segment for a repo file; README and SKILL take their folder's name,
 * or their own when the file sits in the repo root.
 */
export const defaultDocPath = (file: string): string => {
  const base = posix.basename(file, '.md');
  const folder = posix.basename(posix.dirname(file));
  const name =
    /^(readme|skill)$/i.test(base) && folder !== '' && folder !== '.'
      ? folder
      : base;
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

const assertUnique = (kind: string, values: string[]) => {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new Error(`Docs manifest has a duplicate ${kind}: ${value}`);
    }
    seen.add(value);
  }
};

export const planDocs = (manifest: DocsManifest): PlannedDoc[] => {
  const planned: PlannedDoc[] = [];

  for (const [sectionIndex, section] of manifest.sections.entries()) {
    const children = section.docs.map((doc) => ({
      title: doc.title,
      path: `${section.path}/${doc.path ?? defaultDocPath(doc.file)}`,
      file: doc.file
    }));

    planned.push({
      path: section.path,
      order: sectionIndex + 1,
      title: section.title,
      ...(section.index
        ? { file: section.index }
        : {
            generated: {
              title: section.title,
              children,
              ...(section.intro ? { intro: section.intro } : {})
            }
          })
    });

    for (const [docIndex, doc] of section.docs.entries()) {
      planned.push({
        path: children[docIndex]?.path ?? '',
        parentPath: section.path,
        order: docIndex + 1,
        title: doc.title,
        file: doc.file
      });
    }
  }

  for (const doc of planned) {
    const valid = doc.path
      .split('/')
      .every((segment) => slugSegmentSchema.safeParse(segment).success);
    if (!valid) {
      throw new Error(
        `Docs manifest plans an invalid path: ${doc.path} (${doc.file ?? 'generated section page'})`
      );
    }
  }
  assertUnique(
    'path',
    planned.map((doc) => doc.path)
  );
  assertUnique(
    'file',
    planned.flatMap((doc) => {
      const file = doc.file ?? doc.generated?.intro;
      return file ? [file] : [];
    })
  );
  return planned;
};

/** A link to an intro file goes to its section's page. */
export const docPathByFile = (planned: PlannedDoc[]): Map<string, string> =>
  new Map(
    planned.flatMap((doc) => {
      const file = doc.file ?? doc.generated?.intro;
      return file ? [[file, doc.path]] : [];
    })
  );
