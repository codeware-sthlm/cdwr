import { describe, expect, it } from 'vitest';

import {
  type ChatEvent,
  type ChatItem,
  isClosed,
  lastChatEventId,
  mergeChatEvents,
  parseChatEvent,
  threadLabels
} from './chat';

const AT = '2026-12-22T10:00:00Z';

const raw = (
  kind: string,
  body: unknown,
  id = 1,
  actor: string | null = null
) => ({
  id,
  at: AT,
  kind,
  actor,
  body
});

describe('parseChatEvent', () => {
  const valid: [ChatEvent['kind'], unknown][] = [
    ['user-text', { text: 'hi' }],
    ['agent-text', { text: 'hello' }],
    ['agent-text', { text: '```x```', note: 'not a valid card' }],
    ['tool-use', { id: 'tu1', name: 'Read', input: { path: 'a' } }],
    ['tool-use', { id: 'tu2', name: 'Bash', input_text: '{"command":"…' }],
    ['tool-result', { id: 'tu1', text: 'ok', error: false }],
    ['ticket-draft', { title: 'T', description: 'D', ready: false }],
    [
      'command-proposal',
      { kind: 'merge', args: { ticket: 'COD-1', pr: 2 }, why: null }
    ],
    ['label-suggestion', { labels: ['docs'] }],
    ['label-suggestion', { labels: ['docs', 'bug-fix', 'a1'] }],
    [
      'ticket-edit',
      {
        ticket: 'COD-12',
        field: 'priority',
        before: 'Low',
        after: 'High',
        why: null
      }
    ],
    ['turn-end', { upto: 4, cost: 0.4, turns: 3, session: true }],
    ['turn-end', { upto: 4, error: 'cap' }]
  ];

  it.each(valid)('reads a %s event', (kind, body) => {
    const item = parseChatEvent(raw(kind, body, 9, 'mac'));
    expect(item.kind).toBe(kind);
    expect(item.id).toBe(9);
  });

  it('keeps the actor of a user row and the null of the agent’s', () => {
    expect(
      parseChatEvent(raw('user-text', { text: 'a' }, 1, 'mac'))
    ).toMatchObject({ actor: 'mac' });
    expect(parseChatEvent(raw('agent-text', { text: 'a' }))).toMatchObject({
      actor: null
    });
  });

  const invalid: [string, string, unknown][] = [
    ['user-text', 'no text', {}],
    ['agent-text', 'a text that is no string', { text: 3 }],
    ['tool-use', 'no name', { id: 'x' }],
    ['tool-result', 'no error flag', { id: 'x', text: '' }],
    [
      'ticket-draft',
      'a ready that is no boolean',
      { title: 't', description: 'd', ready: 'yes' }
    ],
    ['command-proposal', 'no why', { kind: 'merge', args: {} }],
    ['turn-end', 'no upto', { cost: 1 }],
    [
      'ticket-edit',
      'a field outside the set',
      { ticket: 'COD-1', field: 'estimate', before: '', after: '3', why: null }
    ],
    [
      'ticket-edit',
      'a ticket that is no COD id',
      { ticket: 'ABC-1', field: 'title', before: 'a', after: 'b', why: null }
    ],
    [
      'ticket-edit',
      'no before',
      { ticket: 'COD-1', field: 'title', after: 'b', why: null }
    ],
    [
      'ticket-edit',
      'a priority outside the six names',
      {
        ticket: 'COD-1',
        field: 'priority',
        before: 'None',
        after: 'Normal',
        why: null
      }
    ],
    [
      'ticket-edit',
      'a priority before outside the six names',
      {
        ticket: 'COD-1',
        field: 'priority',
        before: 'Normal',
        after: 'High',
        why: null
      }
    ],
    [
      'ticket-edit',
      'an empty title',
      { ticket: 'COD-1', field: 'title', before: 'a', after: '', why: null }
    ],
    [
      'ticket-edit',
      'a title over 200 characters',
      {
        ticket: 'COD-1',
        field: 'title',
        before: 'a',
        after: 'x'.repeat(201),
        why: null
      }
    ],
    [
      'ticket-edit',
      'an added agent label',
      {
        ticket: 'COD-1',
        field: 'labels',
        before: 'bug',
        after: 'bug, agent:ready',
        why: null
      }
    ],
    [
      'ticket-edit',
      'a removed sentry label',
      {
        ticket: 'COD-1',
        field: 'labels',
        before: 'bug, Sentry',
        after: 'bug',
        why: null
      }
    ],
    [
      'ticket-edit',
      'an added later label without a space',
      {
        ticket: 'COD-1',
        field: 'labels',
        before: 'bug',
        after: 'bug,later',
        why: null
      }
    ],
    ['label-suggestion', 'no labels', {}],
    ['label-suggestion', 'an empty list', { labels: [] }],
    ['label-suggestion', 'four labels', { labels: ['a', 'b', 'c', 'd'] }],
    ['label-suggestion', 'a label with capitals', { labels: ['Docs'] }],
    [
      'label-suggestion',
      'a label over 24 characters',
      { labels: ['a'.repeat(25)] }
    ]
  ];

  it.each(invalid)(
    'falls back to unreadable for a %s with %s',
    (kind, _, body) => {
      const row = raw(kind, body, 5);
      expect(parseChatEvent(row)).toEqual({
        kind: 'unreadable',
        id: 5,
        at: AT,
        raw: row
      });
    }
  );

  it('falls back to unreadable for a kind it does not know', () => {
    const row = raw('image', { url: 'x' }, 6);
    expect(parseChatEvent(row)).toMatchObject({ kind: 'unreadable', id: 6 });
  });

  it.each([null, undefined, 'text', 4, [], { kind: 'user-text' }])(
    'never throws on %j',
    (value) => {
      expect(parseChatEvent(value)).toEqual({
        kind: 'unreadable',
        id: 0,
        at: '',
        raw: value
      });
    }
  );
});

describe('mergeChatEvents', () => {
  const item = (id: number, text = String(id)): ChatItem =>
    parseChatEvent(raw('agent-text', { text }, id));

  it('appends newer events and sorts by id', () => {
    expect(
      mergeChatEvents([item(1), item(2)], [item(4), item(3)]).map((e) => e.id)
    ).toEqual([1, 2, 3, 4]);
  });

  it('keeps one event per id, the latest read', () => {
    const merged = mergeChatEvents([item(1, 'old'), item(2)], [item(2, 'new')]);
    expect(merged.map((e) => e.id)).toEqual([1, 2]);
    expect(merged[1]).toMatchObject({ body: { text: 'new' } });
  });

  it('does not change what it was given', () => {
    const loaded = [item(1)];
    mergeChatEvents(loaded, [item(2)]);
    expect(loaded).toHaveLength(1);
  });
});

describe('lastChatEventId', () => {
  it('is the newest id, or undefined with none', () => {
    expect(lastChatEventId([])).toBeUndefined();
    expect(
      lastChatEventId([
        parseChatEvent(raw('user-text', { text: 'a' }, 3)),
        parseChatEvent(raw('user-text', { text: 'b' }, 8))
      ])
    ).toBe(8);
  });
});

describe('threadLabels', () => {
  it('is the labels, none for a row from before the migration', () => {
    expect(threadLabels({ labels: ['docs'] })).toEqual(['docs']);
    expect(threadLabels({})).toEqual([]);
  });
});

describe('isClosed', () => {
  it('is true for a closed thread only', () => {
    expect(isClosed({ status: 'closed' })).toBe(true);
    expect(isClosed({ status: 'open' })).toBe(false);
  });
});
