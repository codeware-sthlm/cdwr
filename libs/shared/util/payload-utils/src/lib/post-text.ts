import type { Post } from '@codeware/shared/util/payload-types';

/**
 * Minimal structural type covering both text nodes (have `text`) and
 * element nodes (have `children`) in a Lexical serialized editor state.
 */
type LexicalNode = {
  text?: string;
  children?: Array<LexicalNode>;
};

function extractText(node: LexicalNode): string {
  if (typeof node.text === 'string') {
    return node.text;
  }
  return Array.isArray(node.children)
    ? node.children.map(extractText).join(' ')
    : '';
}

/**
 * The plain text of a post's Lexical rich text content, nodes joined by a
 * space and not trimmed. Empty when the post has no content.
 */
export function postPlainText(post: Post): string {
  const content = post.content;
  if (!content?.root?.children) {
    return '';
  }
  return (content.root.children as Array<LexicalNode>)
    .map(extractText)
    .join(' ');
}
