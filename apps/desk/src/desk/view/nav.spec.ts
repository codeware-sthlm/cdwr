import { describe, expect, it } from 'vitest';

import { PAGES } from '../state';

import { PAGE_TITLE, pageOf } from './nav';

describe('pageOf', () => {
  it('lights the Queue row for the tree', () => {
    expect(pageOf('tree')).toBe('queue');
  });

  it.each(PAGES)('keeps %s as itself', (page) => {
    expect(pageOf(page)).toBe(page);
  });

  it('titles every page', () => {
    expect(Object.keys(PAGE_TITLE)).toEqual([...PAGES]);
  });
});
