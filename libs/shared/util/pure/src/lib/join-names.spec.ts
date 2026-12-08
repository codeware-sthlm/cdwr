import { describe, expect, it } from 'vitest';

import { joinNames } from './join-names';

describe('joinNames', () => {
  it('is empty for none', () => {
    expect(joinNames([])).toBe('');
  });

  it('is the name itself for one', () => {
    expect(joinNames(['a'])).toBe('a');
  });

  it('joins two with and', () => {
    expect(joinNames(['a', 'b'])).toBe('a and b');
  });

  it('separates three or more with commas and ends with and', () => {
    expect(joinNames(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
