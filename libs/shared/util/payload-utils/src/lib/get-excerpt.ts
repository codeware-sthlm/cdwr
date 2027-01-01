import type { Post } from '@codeware/shared/util/payload-types';

import { postPlainText } from './post-text';

/**
 * Extract a plain text excerpt from a post's Lexical rich text content.
 *
 * @param post - The post to extract the excerpt from
 * @param maxLength - Maximum character length before truncation (default 200)
 * @returns Plain text excerpt, truncated at a word boundary if needed
 */
export function getExcerpt(post: Post, maxLength = 200): string {
  try {
    const fullText = postPlainText(post).trim();

    if (fullText.length <= maxLength) {
      return fullText;
    }

    const truncated = fullText.substring(0, maxLength);
    const lastSpace = truncated.lastIndexOf(' ');
    return lastSpace > 0
      ? truncated.substring(0, lastSpace) + '...'
      : truncated + '...';
  } catch {
    return '';
  }
}
