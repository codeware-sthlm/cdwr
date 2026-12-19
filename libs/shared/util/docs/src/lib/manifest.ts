import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { z } from 'zod';

export const slugSegmentSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const isInsideRepo = (path: string): boolean =>
  !isAbsolute(path) &&
  !path.startsWith('/') &&
  !path.split(/[\\/]/).includes('..');

const markdownFileSchema = z
  .string()
  .min(1)
  .endsWith('.md')
  .refine(isInsideRepo, { message: 'must be a relative path inside the repo' });

const manifestDocSchema = z
  .object({
    file: markdownFileSchema,
    path: slugSegmentSchema.optional(),
    title: z.string().min(1).optional()
  })
  .strict();

const manifestSectionSchema = z
  .object({
    title: z.string().min(1),
    path: slugSegmentSchema,
    index: markdownFileSchema.optional(),
    /** Opens the generated page of a section without an index file */
    intro: markdownFileSchema.optional(),
    docs: z.array(manifestDocSchema)
  })
  .strict()
  .refine((section) => !(section.index && section.intro), {
    message: "a section takes either 'index' or 'intro', not both",
    path: ['intro']
  });

export const docsManifestSchema = z
  .object({ sections: z.array(manifestSectionSchema) })
  .strict();

export type DocsManifest = z.infer<typeof docsManifestSchema>;
export type ManifestSection = z.infer<typeof manifestSectionSchema>;
export type ManifestDoc = z.infer<typeof manifestDocSchema>;

const formatPath = (path: ReadonlyArray<PropertyKey>): string =>
  path.reduce<string>(
    (acc, key) =>
      typeof key === 'number'
        ? `${acc}[${key}]`
        : acc
          ? `${acc}.${String(key)}`
          : String(key),
    ''
  ) || '(root)';

/** Validate manifest JSON, throwing one readable error listing every issue. */
export const parseManifest = (json: unknown): DocsManifest => {
  const result = docsManifestSchema.safeParse(json);
  if (result.success) {
    return result.data;
  }
  const lines = result.error.issues.map(
    (issue) => `${formatPath(issue.path)}: ${issue.message}`
  );
  throw new Error(`Invalid docs manifest:\n${lines.join('\n')}`);
};

export const readManifest = async (
  root: string,
  file = 'docs.manifest.json'
): Promise<DocsManifest> => {
  if (!isInsideRepo(file)) {
    throw new Error(
      `Manifest file '${file}' must be a relative path inside the repo`
    );
  }
  return parseManifest(JSON.parse(await readFile(join(root, file), 'utf-8')));
};
