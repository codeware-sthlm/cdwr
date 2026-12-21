import { describe, expect, it } from 'vitest';

import { type RowIds, isUnder, toLocalPath, toWirePath } from './wire-path';

const tree: Record<string, string[]> = {
  layout: ['a1', 'b2'],
  'layout.1.columns': ['c3', 'd4']
};
const rowIds: RowIds = (path) => tree[path];

describe('wire path', () => {
  it.each([
    ['title', 'title'],
    ['layout.0.text', 'layout.#a1.text'],
    ['layout.1.columns.1.text', 'layout.#b2.columns.#d4.text'],
    ['tags.3.label', 'tags.3.label']
  ])('round-trips %s', (local, wire) => {
    expect(toWirePath(local, rowIds)).toBe(wire);
    expect(toLocalPath(wire, rowIds)).toBe(local);
  });

  it('gives null for an index out of range', () => {
    expect(toWirePath('layout.2.text', rowIds)).toBeNull();
  });

  it('gives null for an unknown row id', () => {
    expect(toLocalPath('layout.#zz.text', rowIds)).toBeNull();
    expect(toLocalPath('tags.#a1', rowIds)).toBeNull();
  });
});

describe('isUnder', () => {
  it.each([
    ['a.b', 'a.b', true],
    ['a.b.c', 'a.b', true],
    ['a.bc', 'a.b', false],
    ['a', 'a.b', false]
  ])('%s under %s is %s', (path, prefix, expected) => {
    expect(isUnder(path, prefix)).toBe(expected);
  });
});
