import type { Post } from '@codeware/shared/util/payload-types';

import { postPlainText } from './post-text';

const WORDS_PER_MINUTE = 220;

/**
 * Minutes it takes to read a post's content, rounded up and at least 1.
 *
 * @param post - The post to measure
 * @returns The reading time in minutes, or `null` when the post has no words
 */
export function readingMinutes(post: Post): number | null {
  try {
    const words = postPlainText(post).split(/\s+/).filter(Boolean).length;
    return words ? Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)) : null;
  } catch {
    return null;
  }
}
