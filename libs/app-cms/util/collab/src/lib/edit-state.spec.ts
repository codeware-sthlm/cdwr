import { describe, expect, it } from 'vitest';

import { createEditState, sameValue } from './edit-state';
import type { ServerEditMessage } from './protocol';

const me = 'tab-me';
const peer = { id: '1', name: 'Ann', color: '#fff' };

const edit = (
  tab: string,
  seq: number,
  changes: { path: string; value: unknown }[]
): ServerEditMessage => ({
  type: 'edit',
  tab,
  seq,
  locale: null,
  changes,
  from: peer,
  at: 0
});

const move = (
  tab: string,
  seq: number,
  after: string | null
): ServerEditMessage => ({
  type: 'row-move',
  tab,
  seq,
  locale: null,
  path: 'layout',
  rowId: 'r1',
  after,
  from: peer,
  at: 0
});

describe('sameValue', () => {
  it.each([
    [{ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }, true],
    [[1, 2], [2, 1], false],
    [{ a: 1 }, { a: 2 }, false],
    ['x', 'x', true],
    [undefined, undefined, true],
    [null, undefined, false]
  ])('%j vs %j is %s', (a, b, expected) => {
    expect(sameValue(a, b)).toBe(expected);
  });
});

describe('changed and seed', () => {
  it('seeds unknown paths silently and reports differing ones', () => {
    const state = createEditState();
    expect(state.changed({ a: 1, b: 2 })).toEqual([]);
    expect(state.changed({ a: 1, b: 3 })).toEqual(['b']);
  });

  it('seed sets baselines without reporting', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    expect(state.changed({ a: 1 })).toEqual([]);
    expect(state.changed({ a: 2 })).toEqual(['a']);
  });

  it('numbers sends from 1', () => {
    const state = createEditState();
    expect([state.nextSeq(), state.nextSeq()]).toEqual([1, 2]);
  });

  it('does not report an applied remote value', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    expect(
      state.receive(edit('other', 1, [{ path: 'a', value: 2 }]), me)
    ).toEqual([{ path: 'a', value: 2 }]);
    expect(state.changed({ a: 2 })).toEqual([]);
  });

  it('does not report a sent value', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    state.sent([{ path: 'a', value: 5 }], state.nextSeq());
    expect(state.changed({ a: 5 })).toEqual([]);
  });
});

describe('pending and held', () => {
  it('holds a remote value while pending and drops it on our echo', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    state.sent([{ path: 'a', value: 5 }], state.nextSeq());
    expect(
      state.receive(edit('other', 1, [{ path: 'a', value: 9 }]), me)
    ).toEqual([]);
    expect(state.receive(edit(me, 1, [{ path: 'a', value: 5 }]), me)).toEqual(
      []
    );
    expect(state.giveUp('a')).toBeNull();
    expect(state.isClean(1)).toBe(true);
  });

  it('keeps pending on an echo with a lower seq', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    state.sent([{ path: 'a', value: 5 }], 1);
    state.sent([{ path: 'a', value: 6 }], 2);
    state.receive(edit('other', 1, [{ path: 'a', value: 9 }]), me);
    state.receive(edit(me, 1, [{ path: 'a', value: 5 }]), me);
    expect(state.isClean(2)).toBe(false);
    expect(
      state.receive(edit('other', 2, [{ path: 'a', value: 8 }]), me)
    ).toEqual([]);
    state.receive(edit(me, 2, [{ path: 'a', value: 6 }]), me);
    expect(state.isClean(2)).toBe(true);
  });

  it('giveUp applies the held value', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    state.sent([{ path: 'a', value: 5 }], 1);
    state.receive(edit('other', 1, [{ path: 'a', value: 9 }]), me);
    expect(state.giveUp('a')).toEqual({ path: 'a', value: 9 });
    expect(state.changed({ a: 9 })).toEqual([]);
    expect(state.giveUp('a')).toBeNull();
  });

  it('holds a remote value while our change of the key is queued', () => {
    const state = createEditState();
    state.seed({ a: 1 });
    expect(
      state.receive(
        edit('other', 1, [{ path: 'a', value: 9 }]),
        me,
        (key) => key === 'a'
      )
    ).toEqual([]);
    expect(state.isHeld('a')).toBe(true);
    // Without the queue it applies
    expect(
      state.receive(
        edit('other', 2, [{ path: 'b', value: 3 }]),
        me,
        () => false
      )
    ).toEqual([{ path: 'b', value: 3 }]);
  });

  it('holds a remote move of a row while our move is pending', () => {
    const state = createEditState();
    state.sentMove('layout', 'r1', 1);
    expect(state.receive(move('other', 1, 'r0'), me)).toEqual([]);
    state.receive(move(me, 1, null), me);
    expect(state.giveUp('layout#r1')).toBeNull();
    expect(state.receive(move('other', 2, 'r2'), me)).toEqual([
      { path: 'layout#r1', value: 'r2' }
    ]);
  });
});

describe('removeRow', () => {
  it('clears keys under the row only', () => {
    const state = createEditState();
    state.seed({
      'layout.#r1.text': 'a',
      'layout.#r1.columns.#c.text': 'b',
      'layout.#r10.text': 'c',
      title: 't'
    });
    state.sent([{ path: 'layout.#r1.text', value: 'z' }], 1);
    state.removeRow('layout', 'r1');
    expect(state.isClean(1)).toBe(true);
    // Dropped baselines are seeded again; kept ones still compare.
    expect(
      state.changed({
        'layout.#r1.text': 'z',
        'layout.#r1.columns.#c.text': 'b',
        'layout.#r10.text': 'changed',
        title: 't'
      })
    ).toEqual(['layout.#r10.text']);
  });

  it('is applied by a row-remove message', () => {
    const state = createEditState();
    state.seed({ 'layout.#r1.text': 'a' });
    state.receive(
      {
        type: 'row-remove',
        tab: 'other',
        seq: 1,
        locale: null,
        path: 'layout',
        rowId: 'r1',
        from: peer,
        at: 0
      },
      me
    );
    expect(state.changed({ 'layout.#r1.text': 'b' })).toEqual([]);
  });
});

describe('isPending', () => {
  it('is true from the send until our echo', () => {
    const state = createEditState();
    state.sent([{ path: 'title', value: 'a' }], 1);
    expect(state.isPending('title')).toBe(true);
    expect(state.isPending('other')).toBe(false);
    state.receive(
      {
        type: 'edit',
        tab: 'me',
        seq: 1,
        locale: null,
        changes: [{ path: 'title', value: 'a' }],
        from: { id: '1', name: 'Ann', color: '#fff' },
        at: 0
      },
      'me'
    );
    expect(state.isPending('title')).toBe(false);
  });
});

describe('isClean', () => {
  it('needs the saver to have applied our latest send', () => {
    const state = createEditState();
    expect(state.isClean(0)).toBe(true);
    state.sentRow(3);
    expect(state.isClean(2)).toBe(false);
    expect(state.isClean(3)).toBe(true);
  });
});
