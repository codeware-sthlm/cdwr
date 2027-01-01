import type { Post } from '@codeware/shared/util/payload-types';
import { describe, expect, it } from 'vitest';

import { readingMinutes } from './reading-minutes';

const words = (count: number) => Array(count).fill('word').join(' ');

const post = (children: Array<unknown> | null): Post =>
  ({
    content: children === null ? null : { root: { children } }
  }) as unknown as Post;

const paragraph = (text: string) => ({ children: [{ text }] });

describe('readingMinutes', () => {
  it('is null for a post without words', () => {
    expect(readingMinutes(post(null))).toBeNull();
    expect(readingMinutes(post([]))).toBeNull();
    expect(readingMinutes(post([paragraph('  \n\t ')]))).toBeNull();
  });

  it('is at least one minute', () => {
    expect(readingMinutes(post([paragraph('word')]))).toBe(1);
  });

  it('rounds up at 220 words a minute', () => {
    expect(readingMinutes(post([paragraph(words(220))]))).toBe(1);
    expect(readingMinutes(post([paragraph(words(221))]))).toBe(2);
  });

  it('counts the words of nested element nodes', () => {
    const nested = {
      children: [
        paragraph(words(150)),
        { children: [{ children: [{ text: words(100) }] }] }
      ]
    };
    expect(readingMinutes(post([nested]))).toBe(2);
  });
});
