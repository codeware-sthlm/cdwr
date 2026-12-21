import { describe, expect, it } from 'vitest';

import { type ChatEventKind, type ChatEventOf, parseChatEvent } from '../chat';
import {
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS
} from '../commands';
import { DAY_MS } from '../format';
import type { ChatAct } from '../state';

import { chatMessages, draftState, proposalState, stopText } from './chat';

const event = <K extends ChatEventKind>(
  id: number,
  kind: K,
  body: ChatEventOf<K>['body']
) =>
  parseChatEvent({ id, at: '2026-12-21T14:02:00Z', kind, actor: null, body });

describe('chatMessages', () => {
  it('makes one message of each user text and one of each run of the agent between them', () => {
    const messages = chatMessages([
      event(1, 'user-text', { text: 'hi' }),
      event(2, 'agent-text', { text: 'one' }),
      event(3, 'agent-text', { text: 'two' }),
      event(4, 'turn-end', { upto: 1 }),
      event(5, 'user-text', { text: 'again' }),
      event(6, 'agent-text', { text: 'three' })
    ]);
    expect(messages.map((m) => [m.from, m.id])).toEqual([
      ['user', 1],
      ['agent', 2],
      ['user', 5],
      ['agent', 6]
    ]);
    const first = messages[1];
    expect(first.from === 'agent' && first.parts.map((p) => p.kind)).toEqual([
      'text',
      'text',
      'end'
    ]);
  });

  it('pairs a tool-result with its tool-use by id, in one part', () => {
    const [message] = chatMessages([
      event(1, 'tool-use', { id: 'a', name: 'search', input: { q: 'x' } }),
      event(2, 'tool-use', { id: 'b', name: 'read' }),
      event(3, 'tool-result', { id: 'a', text: 'found', error: false })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(message.parts).toHaveLength(2);
    expect(message.parts[0]).toMatchObject({
      kind: 'tool',
      name: 'search',
      result: { text: 'found', error: false }
    });
    expect(message.parts[1]).toMatchObject({ kind: 'tool', result: null });
  });

  it('shows a result with no tool-use as a tool of its own', () => {
    const [message] = chatMessages([
      event(3, 'tool-result', { id: 'gone', text: 'late', error: true })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(message.parts).toEqual([
      expect.objectContaining({
        kind: 'tool',
        name: 'result',
        result: { text: 'late', error: true }
      })
    ]);
  });
});

describe('draftState', () => {
  const none = new Map<string, never>();
  it('is idle without a row or a press', () => {
    expect(draftState(7, none, new Map())).toEqual({ state: 'idle' });
  });

  it('reads the command rows first: filed beats pending beats refused', () => {
    const acts = new Map<number, ChatAct>([[7, { state: 'sending' }]]);
    expect(
      draftState(7, new Map([['7', { state: 'applied', at: null }]]), acts)
    ).toEqual({ state: 'filed' });
    expect(
      draftState(7, new Map([['7', { state: 'pending' }]]), new Map())
    ).toEqual({ state: 'pending' });
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'no' }]]),
        new Map()
      )
    ).toEqual({ state: 'refused', note: 'no' });
  });

  it('follows this desk’s own press until a row arrives', () => {
    const state = (act: ChatAct) =>
      draftState(7, none, new Map<number, ChatAct>([[7, act]]));
    expect(state({ state: 'sending' })).toEqual({ state: 'pending' });
    expect(state({ state: 'sent', status: 'pending', note: null })).toEqual({
      state: 'pending'
    });
    expect(state({ state: 'sent', status: 'applied', note: null })).toEqual({
      state: 'filed'
    });
    expect(state({ state: 'refused', note: 'bad' })).toEqual({
      state: 'refused',
      note: 'bad'
    });
  });
});

describe('draftState, row against press', () => {
  const sent: ChatAct = { state: 'sent', status: 'pending', note: null };
  const acts = new Map<number, ChatAct>([[7, sent]]);

  it('lets a refused row win over this desk’s sent press, and brings the button back', () => {
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'Linear said no' }]]),
        acts
      )
    ).toEqual({ state: 'refused', note: 'Linear said no' });
  });

  it('lets an expired row win over the press, so the button is back', () => {
    expect(draftState(7, new Map([['7', { state: 'expired' }]]), acts)).toEqual(
      { state: 'idle' }
    );
  });

  it('keeps showing a press in flight over a refused row', () => {
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'no' }]]),
        new Map<number, ChatAct>([[7, { state: 'sending' }]])
      )
    ).toEqual({ state: 'pending' });
  });
});

describe('proposalState', () => {
  const NOW = Date.parse('2026-12-22T12:00:00Z');
  const AT = '2026-12-22T10:00:00Z';
  const proposal = () =>
    event(5, 'command-proposal', {
      kind: 'merge',
      args: { ticket: 'COD-12', pr: 5 },
      why: null
    });
  const item = (at: string) => {
    const e = proposal();
    return e.kind === 'command-proposal' ? { ...e, at } : e;
  };
  const row = (
    id: number,
    status: string,
    extra: Partial<CommandRowLike> = {}
  ): CommandRowLike => ({
    id,
    at: '2026-12-22T10:05:00Z',
    // jsonb hands the keys back in another order
    args: { pr: 5, ticket: 'COD-12' },
    host: 'nuc',
    kind: 'merge',
    status,
    applied_at: status === 'pending' ? null : '2026-12-22T10:06:00Z',
    note: null,
    ...extra
  });
  const state = (rows: CommandRowLike[], act?: ChatAct, at = AT, now = NOW) => {
    const e = item(at);
    if (e.kind !== 'command-proposal') throw new Error('not a proposal');
    return proposalState(e, rows, 'nuc', act, now);
  };

  it('is open with no row and no press', () => {
    expect(state([])).toEqual({ state: 'open' });
  });

  it('follows the row after a reload, whatever the order of the args’ keys', () => {
    expect(state([row(1, 'pending')])).toEqual({ state: 'pending' });
    expect(state([row(1, 'applied', { note: 'merged' })])).toEqual({
      state: 'applied',
      note: 'merged'
    });
    expect(
      state(
        [row(1, 'refused', { note: 'PR is not green' })],
        undefined,
        AT,
        Date.parse('2026-12-22T10:10:00Z')
      )
    ).toEqual({
      state: 'refused',
      note: 'PR is not green'
    });
  });

  it('takes the newest of the matching rows', () => {
    expect(state([row(2, 'applied'), row(1, 'refused')])).toEqual({
      state: 'applied',
      note: null
    });
  });

  it('ignores rows of another kind, args, host or from before the proposal', () => {
    expect(state([row(1, 'applied', { kind: 'copilot' })])).toEqual({
      state: 'open'
    });
    expect(
      state([row(1, 'applied', { args: { ticket: 'COD-12', pr: 6 } })])
    ).toEqual({ state: 'open' });
    expect(state([row(1, 'applied', { host: 'mac' })])).toEqual({
      state: 'open'
    });
    expect(state([row(1, 'applied', { at: '2026-12-22T09:00:00Z' })])).toEqual({
      state: 'open'
    });
  });

  it('lets this desk’s press stand in until its row arrives', () => {
    expect(state([], { state: 'sending' })).toEqual({ state: 'sending' });
    expect(state([], { state: 'sent', status: 'pending', note: null })).toEqual(
      { state: 'pending' }
    );
    expect(
      state([], { state: 'sent', status: 'applied', note: 'done' })
    ).toEqual({ state: 'applied', note: 'done' });
    expect(state([], { state: 'refused', note: 'no' })).toEqual({
      state: 'refused',
      note: 'no'
    });
  });

  it('shows the scheduler’s refusal of a press that was sent', () => {
    expect(
      state(
        [row(1, 'refused', { note: 'PR is not green' })],
        { state: 'sent', status: 'pending', note: null },
        AT,
        Date.parse('2026-12-22T10:10:00Z')
      )
    ).toEqual({ state: 'refused', note: 'PR is not green' });
  });

  it('is open again once a refusal or a pending row has lapsed, not held by the press', () => {
    const sentAct: ChatAct = { state: 'sent', status: 'pending', note: null };
    expect(
      state(
        [row(1, 'refused')],
        sentAct,
        AT,
        Date.parse(row(1, 'refused').applied_at ?? '') + REFUSED_SHOW_MS + 1000
      )
    ).toEqual({ state: 'open' });
    expect(
      state(
        [row(1, 'pending')],
        sentAct,
        AT,
        Date.parse(row(1, 'pending').at) + PENDING_MAX_MS + 1000
      )
    ).toEqual({ state: 'open' });
  });

  it('is stale when over a day old and no row matches, and not otherwise', () => {
    const old = '2026-12-20T10:00:00Z';
    const now = Date.parse(old) + DAY_MS + 1000;
    expect(state([], undefined, old, now)).toEqual({ state: 'stale' });
    expect(
      state(
        [row(1, 'applied', { at: '2026-12-20T10:05:00Z' })],
        undefined,
        old,
        now
      )
    ).toEqual({ state: 'applied', note: null });
  });

  it('is open for a proposal the function would refuse, which its card says', () => {
    const bad = event(6, 'command-proposal', {
      kind: 'merge',
      args: {},
      why: null
    });
    if (bad.kind !== 'command-proposal') throw new Error('not a proposal');
    expect(proposalState(bad, [], 'nuc', undefined, NOW)).toEqual({
      state: 'open'
    });
  });
});

describe('stopText', () => {
  it('names the cap, quotes any other reason and is null for none', () => {
    expect(stopText('cap')).toBe('Stopped at the monthly chat cap.');
    expect(stopText('boom')).toBe('Stopped: boom');
    expect(stopText(undefined)).toBeNull();
  });
});
