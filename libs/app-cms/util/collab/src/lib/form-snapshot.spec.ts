import { describe, expect, it } from 'vitest';

import {
  type FormStateLike,
  type RowOp,
  type RowRef,
  applyRowOp,
  diffRows,
  isRichText,
  loadingRowIds,
  snapshotForm
} from './form-snapshot';

const ref = (id: string, blockType: string | null = null): RowRef => ({
  id,
  blockType
});

describe('snapshotForm', () => {
  const state: FormStateLike = {
    id: { value: 'doc1' },
    _status: { value: 'draft' },
    createdAt: { value: 'c' },
    updatedAt: { value: 'u' },
    updatedBy: { value: 1 },
    tenant: { value: 7 },
    title: { value: 'Hello' },
    layout: {
      value: 2,
      rows: [
        { id: 'a', blockType: 'hero' },
        { id: 'b', blockType: 'text' }
      ]
    },
    'layout.0.id': { value: 'a' },
    'layout.0.blockType': { value: 'hero' },
    'layout.0.blockName': { value: 'First' },
    'layout.0.heading': { value: 'H' },
    'layout.0.columns': { value: 1, rows: [{ id: 'c' }] },
    'layout.0.columns.0.id': { value: 'c' },
    'layout.0.columns.0.text': { value: 'x' },
    'layout.1.id': { value: 'b' },
    'layout.1.blockType': { value: 'text' },
    'layout.1.body': { value: { root: { children: [] } } },
    tags: { value: 0, rows: [] },
    'group.nested': { value: 'n' }
  };

  it('keys values by wire path and leaves out parents, row meta and root fields', () => {
    expect(snapshotForm(state).values).toEqual({
      title: 'Hello',
      'layout.#a.blockName': 'First',
      'layout.#a.heading': 'H',
      'layout.#a.columns.#c.text': 'x',
      'layout.#b.body': { root: { children: [] } },
      'group.nested': 'n'
    });
  });

  it('lists row ids per array, nested arrays inside blocks included', () => {
    expect(snapshotForm(state).rows).toEqual({
      layout: [ref('a', 'hero'), ref('b', 'text')],
      'layout.#a.columns': [ref('c')],
      tags: []
    });
  });

  it('skips a path whose row index is out of range', () => {
    const bad: FormStateLike = {
      layout: { value: 1, rows: [{ id: 'a' }] },
      'layout.3.title': { value: 'x' },
      'layout.0.title': { value: 'y' }
    };
    expect(snapshotForm(bad).values).toEqual({ 'layout.#a.title': 'y' });
  });

  it('keeps a user field named like a root field when it is not at the root', () => {
    const nested: FormStateLike = { 'meta.id': { value: 'm' } };
    expect(snapshotForm(nested).values).toEqual({ 'meta.id': 'm' });
  });
});

describe('loadingRowIds', () => {
  it('collects rows that are still loading', () => {
    expect(
      loadingRowIds({
        layout: {
          value: 2,
          rows: [{ id: 'a' }, { id: 'b', isLoading: true }]
        },
        title: { value: 'x' }
      })
    ).toEqual(new Set(['b']));
  });
});

describe('isRichText', () => {
  it.each([
    [{ root: { children: [] } }, true],
    [{ root: null }, false],
    [{ root: 'x' }, false],
    [{}, false],
    [null, false],
    ['text', false],
    [[1, 2], false]
  ])('%j -> %s', (value, expected) => {
    expect(isRichText(value)).toBe(expected);
  });
});

const applyAll = (rows: RowRef[], ops: RowOp[]): RowRef[] =>
  ops.reduce(applyRowOp, rows);

const ids = (rows: readonly RowRef[]) => rows.map((row) => row.id);

describe('diffRows', () => {
  const path = 'layout';

  it.each([
    ['no change', ['a', 'b', 'c'], ['a', 'b', 'c'], 0],
    ['add first', ['a'], ['n', 'a'], 1],
    ['add last', ['a'], ['a', 'n'], 1],
    ['add in the middle', ['a', 'b'], ['a', 'n', 'b'], 1],
    ['add several in a row', ['a'], ['a', 'x', 'y', 'z'], 3],
    ['remove', ['a', 'b', 'c'], ['a', 'c'], 1],
    ['remove all', ['a', 'b'], [], 2],
    ['move down by one', ['a', 'b', 'c'], ['b', 'a', 'c'], 1],
    ['move last to first', ['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'], 1],
    ['reverse', ['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a'], 3],
    ['remove, move and add', ['a', 'b', 'c', 'd'], ['n', 'd', 'a', 'c'], 3]
  ])('%s', (_name, before, after, count) => {
    const beforeRows = before.map((id) => ref(id));
    const afterRows = after.map((id) => ref(id));
    const ops = diffRows({ [path]: beforeRows }, { [path]: afterRows });
    expect(ops).toHaveLength(count);
    expect(ids(applyAll(beforeRows, ops))).toEqual(after);
  });

  it('carries the block type and the predecessor on an add', () => {
    expect(
      diffRows(
        { layout: [ref('a', 'hero')] },
        { layout: [ref('a', 'hero'), ref('n', 'text')] }
      )
    ).toEqual([
      { kind: 'add', path, rowId: 'n', after: 'a', blockType: 'text' }
    ]);
  });

  it('adds at the start with a null predecessor', () => {
    expect(
      diffRows({ layout: [ref('a')] }, { layout: [ref('n'), ref('a')] })
    ).toEqual([
      { kind: 'add', path, rowId: 'n', after: null, blockType: null }
    ]);
  });

  it('moves one row after its predecessor in the new order', () => {
    expect(
      diffRows(
        { layout: [ref('a'), ref('b'), ref('c')] },
        { layout: [ref('a'), ref('c'), ref('b')] }
      )
    ).toEqual([{ kind: 'move', path, rowId: 'b', after: 'c' }]);
  });

  it('keeps a nested array independent of its parent moving', () => {
    const before = {
      layout: [ref('a'), ref('b')],
      'layout.#a.columns': [ref('c'), ref('d')]
    };
    const after = {
      layout: [ref('b'), ref('a')],
      'layout.#a.columns': [ref('d'), ref('c')]
    };
    const ops = diffRows(before, after);
    expect(ops.map((op) => op.path).sort()).toEqual([
      'layout',
      'layout.#a.columns'
    ]);
    expect(
      ids(
        applyAll(
          before.layout,
          ops.filter((o) => o.path === 'layout')
        )
      )
    ).toEqual(['b', 'a']);
  });

  it('ignores an array present on one side only', () => {
    expect(diffRows({ gone: [ref('a')] }, { fresh: [ref('b')] })).toEqual([]);
    expect(
      diffRows(
        { layout: [ref('a')], nested: [ref('x')] },
        { layout: [ref('a')] }
      )
    ).toEqual([]);
  });

  it('reproduces random reorders with adds and removes', () => {
    // Deterministic generator, so a failure repeats
    let seed = 12345;
    const random = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    for (let round = 0; round < 200; round++) {
      const pool = Array.from({ length: 12 }, (_, i) => `r${i}`);
      const before = pool.filter(() => random(3) > 0);
      const after = pool.filter(() => random(3) > 0);
      // Shuffle both
      for (const list of [before, after]) {
        for (let i = list.length - 1; i > 0; i--) {
          const j = random(i + 1);
          [list[i], list[j]] = [list[j], list[i]];
        }
      }
      const beforeRows = before.map((id) => ref(id));
      const ops = diffRows(
        { [path]: beforeRows },
        { [path]: after.map((id) => ref(id)) }
      );
      expect(ids(applyAll(beforeRows, ops))).toEqual(after);
    }
  });
});

describe('applyRowOp', () => {
  it('appends an add whose predecessor is unknown', () => {
    expect(
      ids(
        applyRowOp([ref('a')], {
          kind: 'add',
          path: 'x',
          rowId: 'n',
          after: 'zzz',
          blockType: null
        })
      )
    ).toEqual(['a', 'n']);
  });

  it('leaves the rows when a move names an unknown row', () => {
    expect(
      ids(
        applyRowOp([ref('a')], {
          kind: 'move',
          path: 'x',
          rowId: 'nope',
          after: null
        })
      )
    ).toEqual(['a']);
  });
});
