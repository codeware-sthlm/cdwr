import { convertMarkdownToLexical } from '@codeware/app-cms/util/content-templates';
import type { Payload } from 'payload';

/** The markdown a definition states for a rich text field, if any. */
const markdownOf = (value: unknown): string | undefined =>
  value &&
  typeof value === 'object' &&
  'markdown' in value &&
  typeof value.markdown === 'string'
    ? value.markdown
    : undefined;

/**
 * Turns the markdown a definition states into the Lexical Payload stores.
 *
 * Kept apart from `resolveBlockReferences` on purpose. That one is a pure
 * lookup against documents this run already created, and being synchronous is
 * what keeps it easy to test. This needs `payload.config` and is asynchronous,
 * so mixing them would make every reference test await something it does not
 * care about.
 *
 * Two blocks carry rich text: `content` in its columns, and `form` in the
 * intro above the fields. Nothing else does.
 *
 * @param payload - Payload instance, for the editor config the conversion needs
 * @param block - One layout block, its references already resolved
 * @returns The same block with any markdown converted
 */
export async function resolveRichText(
  payload: Payload,
  block: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (block['blockType'] === 'form') {
    const markdown = markdownOf(block['introContent']);

    if (markdown === undefined) {
      return block;
    }

    return {
      ...block,
      introContent: await convertMarkdownToLexical(payload.config, markdown)
    };
  }

  const columns = block['columns'];
  if (block['blockType'] !== 'content' || !Array.isArray(columns)) {
    return block;
  }

  return {
    ...block,
    columns: await Promise.all(
      columns.map(async (column: unknown) => {
        if (!column || typeof column !== 'object' || !('richText' in column)) {
          return column;
        }
        const markdown = markdownOf(column.richText);

        if (markdown === undefined) {
          return column;
        }

        return {
          ...column,
          richText: await convertMarkdownToLexical(payload.config, markdown)
        };
      })
    )
  };
}
