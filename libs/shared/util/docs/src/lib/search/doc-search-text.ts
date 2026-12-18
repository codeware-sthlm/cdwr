import { normaliseForSearch } from './normalise';

/** The most characters of title and body that are indexed */
export const DOC_SEARCH_TEXT_LIMIT = 200_000;

type LexicalNode = {
  type?: string;
  text?: unknown;
  fields?: { code?: unknown };
  children?: unknown;
};

const isNode = (value: unknown): value is LexicalNode =>
  typeof value === 'object' && value !== null;

const collect = (node: unknown, out: string[]): void => {
  if (!isNode(node)) return;

  if (typeof node.text === 'string') {
    out.push(node.text);
    return;
  }

  if (node.type === 'block') {
    if (typeof node.fields?.code === 'string') {
      out.push('\n', node.fields.code, '\n');
    }
    return;
  }

  const children = Array.isArray(node.children) ? node.children : [];
  const isBlock = node.type !== undefined && node.type !== 'root';
  if (isBlock) out.push('\n');
  for (const child of children) collect(child, out);
  if (isBlock) out.push('\n');
};

const lexicalText = (content: unknown): string => {
  if (!isNode(content)) return '';
  const root = (content as { root?: unknown }).root;
  const out: string[] = [];
  collect(root, out);
  return out.join('');
};

/**
 * The text to index for a doc: the title, then the body. The body is the
 * markdown when there is any, otherwise the plain text of the rich text.
 */
export function docSearchText(doc: {
  title?: string | null;
  markdown?: string | null;
  content?: unknown;
}): string {
  const body =
    typeof doc.markdown === 'string' && doc.markdown.length > 0
      ? doc.markdown
      : lexicalText(doc.content);

  return normaliseForSearch(
    `${doc.title ?? ''}\n${body}`.slice(0, DOC_SEARCH_TEXT_LIMIT)
  );
}
