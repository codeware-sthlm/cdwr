import { describe, expect, it } from 'vitest';

import {
  parseClientMessage,
  parseEditMessage,
  parseServerMessage
} from './protocol';

const base = { tab: 'tab-1', locale: 'en' };
const peer = { id: '1', name: 'Ann', color: '#fff' };

const messages: Record<string, unknown> = {
  edit: {
    type: 'edit',
    ...base,
    seq: 1,
    changes: [{ path: 'title', value: 'x' }]
  },
  'row-add': {
    type: 'row-add',
    ...base,
    seq: 2,
    path: 'layout',
    rowId: 'r1',
    after: null,
    blockType: 'text',
    values: { text: 'a', 'columns.#x.text': 'b' }
  },
  'row-move': {
    type: 'row-move',
    ...base,
    seq: 3,
    path: 'layout',
    rowId: 'r1',
    after: 'r0'
  },
  'row-remove': {
    type: 'row-remove',
    ...base,
    seq: 4,
    path: 'layout',
    rowId: 'r1'
  },
  'sync-request': { type: 'sync-request', ...base, request: 'req-1' },
  'sync-reply': {
    type: 'sync-reply',
    ...base,
    request: 'req-1',
    to: 'tab-2',
    fields: [{ path: 'title', value: 1 }],
    rows: [{ path: 'layout', ids: [{ id: 'r1', blockType: null }] }],
    modified: true
  },
  'saved-state': {
    type: 'saved-state',
    tab: 'tab-1',
    versionId: 12,
    applied: { 'tab-2': 3 }
  }
};

const edit = (patch: Record<string, unknown>) => ({
  ...(messages['edit'] as object),
  ...patch
});

describe('edit-family messages', () => {
  it.each(Object.keys(messages))('parses %s', (type) => {
    expect(parseClientMessage(messages[type])?.type).toBe(type);
    expect(parseEditMessage(messages[type])?.type).toBe(type);
  });

  it('parses an unset field value after a JSON round trip', () => {
    const unset = [{ path: 'layout.#r1.blockName', value: undefined }];
    const wire = (message: Record<string, unknown>) =>
      JSON.parse(JSON.stringify(message));

    expect(parseEditMessage(wire(edit({ changes: unset })))).not.toBeNull();
    expect(
      parseEditMessage(
        wire({ ...(messages['sync-reply'] as object), fields: unset })
      )
    ).not.toBeNull();
  });

  it.each([
    ['0 changes', edit({ changes: [] }), false],
    ['1 change', edit({ changes: [{ path: 'a', value: 1 }] }), true],
    [
      '100 changes',
      edit({
        changes: Array.from({ length: 100 }, () => ({ path: 'a', value: 1 }))
      }),
      true
    ],
    [
      '101 changes',
      edit({
        changes: Array.from({ length: 101 }, () => ({ path: 'a', value: 1 }))
      }),
      false
    ],
    ['seq 0', edit({ seq: 0 }), false],
    ['seq fraction', edit({ seq: 1.5 }), false],
    ['locale 16', edit({ locale: 'a'.repeat(16) }), true],
    ['locale 17', edit({ locale: 'a'.repeat(17) }), false],
    ['locale empty', edit({ locale: '' }), false],
    ['locale null', edit({ locale: null }), true],
    ['empty path', edit({ changes: [{ path: '', value: 1 }] }), false],
    [
      'path 512',
      edit({ changes: [{ path: 'a'.repeat(512), value: 1 }] }),
      true
    ],
    [
      'path 513',
      edit({ changes: [{ path: 'a'.repeat(513), value: 1 }] }),
      false
    ]
  ])('edit %s', (_, input, ok) => {
    expect(parseEditMessage(input) !== null).toBe(ok);
  });

  it.each([
    ['64 chars', 'a'.repeat(64), true],
    ['65 chars', 'a'.repeat(65), false],
    ['dash and underscore', 'a-b_c', true],
    ['dot', 'a.b', false],
    ['hash', '#a', false],
    ['empty', '', false]
  ])('row id %s', (_, rowId, ok) => {
    const input = { ...(messages['row-remove'] as object), rowId };
    expect(parseEditMessage(input) !== null).toBe(ok);
  });

  it('caps row-add values at 500 keys', () => {
    const values = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
    const row = (n: number) => ({
      ...(messages['row-add'] as object),
      values: values(n)
    });
    expect(parseEditMessage(row(500))).not.toBeNull();
    expect(parseEditMessage(row(501))).toBeNull();
  });

  describe('row-add nested rows', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        path: `columns${i}`,
        ids: [{ id: `c${i}`, blockType: null }]
      }));
    const row = (extra: Record<string, unknown>) => ({
      ...(messages['row-add'] as object),
      ...extra
    });

    it('defaults to no nested rows', () => {
      expect(parseEditMessage(messages['row-add'])).toMatchObject({ rows: [] });
    });

    it('keeps the nested rows with their block types', () => {
      const nested = [
        { path: 'columns', ids: [{ id: 'c1', blockType: 'text' }] },
        { path: 'columns.#c1.items', ids: [{ id: 'i1', blockType: null }] }
      ];
      expect(parseEditMessage(row({ rows: nested }))).toMatchObject({
        rows: nested
      });
    });

    it('caps the nested arrays at 200', () => {
      expect(parseEditMessage(row({ rows: rows(200) }))).not.toBeNull();
      expect(parseEditMessage(row({ rows: rows(201) }))).toBeNull();
    });

    it('refuses a row id that is not a plain id', () => {
      const bad = [{ path: 'columns', ids: [{ id: 'a b', blockType: null }] }];
      expect(parseEditMessage(row({ rows: bad }))).toBeNull();
    });
  });

  it('caps saved-state applied at 50 tabs', () => {
    const applied = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, 1]));
    const state = (n: number) => ({
      ...(messages['saved-state'] as object),
      applied: applied(n)
    });
    expect(parseEditMessage(state(50))).not.toBeNull();
    expect(parseEditMessage(state(51))).toBeNull();
  });

  it('strips a forged from', () => {
    const parsed = parseEditMessage({ ...edit({}), from: peer, at: 1 });
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('from');
  });

  it('refuses presence types in the edit route', () => {
    expect(
      parseEditMessage({
        type: 'hello',
        tab: 'tab-1',
        state: { focus: null, idle: false }
      })
    ).toBeNull();
    expect(parseEditMessage({ type: 'leave', tab: 'tab-1' })).toBeNull();
  });

  it('refuses saved from clients but accepts it from the server', () => {
    const saved = { type: 'saved', versionId: 'v1', from: peer, at: 5 };
    expect(parseClientMessage(saved)).toBeNull();
    expect(parseEditMessage(saved)).toBeNull();
    expect(parseServerMessage(saved)?.type).toBe('saved');
  });

  it('parses relayed edit messages on the server side', () => {
    const relayed = { ...edit({}), from: peer, at: 5 };
    expect(parseServerMessage(relayed)?.type).toBe('edit');
    expect(parseServerMessage(edit({}))).toBeNull();
  });
});
