import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, posix } from 'node:path';

import { convertMarkdownToLexical } from '@codeware/app-cms/util/content-templates';
import { DOC_MEDIA_PREFIX } from '@codeware/app-cms/util/definitions';
import type { MediaOutcome, PreparedDoc } from '@codeware/shared/util/docs';
import type { Doc } from '@codeware/shared/util/payload-types';
import type { Payload, TypedLocale } from 'payload';

import type { docsEditorConfig } from './docs-editor-config';

type EditorConfig = ReturnType<typeof docsEditorConfig>;
type Content = NonNullable<Doc['content']>;
type Child = Content['root']['children'][number];

export type LexicalContext = {
  payload: Payload;
  /** Converts markdown segments */
  editorConfig: EditorConfig;
  /** Converts alert bodies */
  alertEditorConfig: EditorConfig;
  tenantId: number;
  /** Absolute path of the repo checkout */
  root: string;
  dryRun: boolean;
  transactionID: string | number;
  /** Collects what happened to each image */
  media: MediaOutcome[];
};

const sha1 = (value: string): string =>
  createHash('sha1').update(value).digest('hex');

/** Stable per doc and position, so an unchanged doc compares equal on the next run. */
export const blockId = (docPath: string, index: number): string =>
  sha1(`${docPath}:${index}`).slice(0, 24);

export const blockNode = (
  blockType: string,
  fields: Record<string, unknown>,
  id: string
): Child => ({
  type: 'block',
  version: 2,
  format: '',
  fields: { id, blockName: '', blockType, ...fields }
});

const isUrl = (src: string): boolean => /^https?:/i.test(src);

/** Repo path of a local image, relative to its doc first and the repo root second. */
const resolveImage = (
  src: string,
  file: string,
  root: string
): string | undefined =>
  [posix.normalize(posix.join(posix.dirname(file), src)), posix.normalize(src)]
    .filter(
      (candidate) =>
        !posix.isAbsolute(candidate) &&
        candidate !== '..' &&
        !candidate.startsWith('../')
    )
    .find((candidate) => existsSync(join(root, candidate)));

export const segmentsToLexical = async (
  ctx: LexicalContext,
  prepared: PreparedDoc
): Promise<{ content: Content; warnings: string[] }> => {
  const {
    payload,
    editorConfig,
    alertEditorConfig,
    tenantId,
    root,
    dryRun,
    transactionID
  } = ctx;
  const warnings: string[] = [];
  const children: Child[] = [];
  // Images resolve against the intro file on a generated page
  const sourceFile = prepared.file ?? prepared.intro;

  const convert = (markdown: string, config: EditorConfig) =>
    convertMarkdownToLexical(payload.config, markdown, config);

  for (const [i, segment] of prepared.segments.entries()) {
    const id = blockId(prepared.path, i);

    switch (segment.kind) {
      case 'markdown':
        children.push(
          ...(await convert(segment.markdown, editorConfig)).root.children
        );
        break;

      case 'code':
        children.push(
          blockNode(
            'code',
            { language: segment.language, code: segment.code },
            id
          )
        );
        break;

      case 'mermaid':
        children.push(blockNode('mermaid', { code: segment.code }, id));
        break;

      case 'alert':
        children.push(
          blockNode(
            'alert',
            {
              kind: segment.alert,
              content: await convert(segment.markdown, alertEditorConfig)
            },
            id
          )
        );
        break;

      case 'image': {
        const url = isUrl(segment.src);
        const repoPath = url
          ? undefined
          : resolveImage(segment.src, sourceFile ?? '', root);
        if (!url && !repoPath) {
          warnings.push(
            `${sourceFile ?? prepared.path}: image '${segment.src}' not found`
          );
          break;
        }

        const source = repoPath ?? segment.src;
        const name = basename(source);
        const filename = `${DOC_MEDIA_PREFIX}${sha1(source).slice(0, 8)}-${name}`;

        let mediaId: number | undefined;
        try {
          // The seed lib is lazy-loaded, so it is imported where it is used
          const { ensureMedia, findMediaId } =
            await import('@codeware/app-cms/feature/seed');
          if (dryRun) {
            mediaId = await findMediaId(
              payload,
              { filename, tenant: tenantId },
              transactionID
            );
            if (mediaId === undefined) {
              ctx.media.push({ filename, action: 'would-upload' });
            }
          } else {
            const result = await ensureMedia(
              payload,
              {
                alt: segment.alt || name,
                // Docs are members-only, so their images must not be public
                external: false,
                filename,
                filePath: repoPath ? join(root, repoPath) : segment.src,
                tags: [],
                tenant: tenantId
              },
              {
                locale: (payload.config.localization
                  ? payload.config.localization.defaultLocale
                  : 'en') as TypedLocale,
                transactionID
              }
            );
            mediaId = typeof result === 'number' ? result : result.id;
            if (typeof result === 'number') {
              // An earlier import may have left the existing file public
              const { errors } = await payload.update({
                collection: 'media',
                where: {
                  and: [
                    { id: { equals: result } },
                    { external: { equals: true } }
                  ]
                },
                data: { external: false },
                depth: 0,
                select: { external: true },
                overrideAccess: true,
                req: { transactionID }
              });
              if (errors.length) {
                throw new Error(
                  errors.map(({ message }) => message).join('; ')
                );
              }
            }
            ctx.media.push({
              filename,
              action: typeof result === 'number' ? 'existed' : 'uploaded'
            });
          }
        } catch (error) {
          warnings.push(
            `${sourceFile ?? prepared.path}: image '${segment.src}' could not be uploaded: ${error instanceof Error ? error.message : String(error)}`
          );
          break;
        }

        if (mediaId !== undefined) {
          children.push(blockNode('image', { media: mediaId }, id));
        }
        break;
      }
    }
  }

  return {
    content: {
      root: {
        type: 'root',
        version: 1,
        direction: 'ltr',
        format: '',
        indent: 0,
        children
      }
    },
    warnings
  };
};
