import { describe, expect, it } from 'vitest';

import { PAGES } from '../state';

import { PAGE_TITLE, pageOf } from './nav';

describe('pageOf', () => {
  it('lights the Queue row for the tree and Agent for its health', () => {
    expect(pageOf('tree')).toBe('queue');
    expect(pageOf('health')).toBe('agent');
  });

  it.each(PAGES)('keeps %s as itself', (page) => {
    expect(pageOf(page)).toBe(page);
  });

  it('titles every page', () => {
    expect(Object.keys(PAGE_TITLE)).toEqual([...PAGES]);
  });
});
