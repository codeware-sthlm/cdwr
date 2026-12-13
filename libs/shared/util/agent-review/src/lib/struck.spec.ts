import { describe, expect, it } from 'vitest';

import { isStruck } from './struck';

describe('isStruck', () => {
  it.each([
    ['~~pnpm a~~', true],
    ['~~pnpm a~~ dropped: x', true],
    ['`~~pnpm a~~` dropped: x', true],
    ['  ~~pnpm a~~ dropped', true],
    ['run `~~x~~`', false],
    ['`~~/bin/x` restore', false],
    ['~~~ fence check', false],
    ['open', false]
  ])('%s → %s', (text, expected) => {
    expect(isStruck(text)).toBe(expected);
  });
});
