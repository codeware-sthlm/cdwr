import { describe, expect, it } from 'vitest';

import {
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS,
  appliedChatCap,
  chatFileCommandStates,
  chatFileKey,
  controlStates
} from './commands';

const AT = '2026-12-22T10:00:00Z';
const NOW = Date.parse('2026-12-22T10:05:00Z');

const row = (
  id: number,
  kind: string,
  status: string,
  extra: Partial<CommandRowLike> = {}
): CommandRowLike => ({
  id,
  at: AT,
  args: {},
  host: 'nuc',
  kind,
  status,
  applied_at: status === 'pending' ? null : AT,
  note: null,
  ...extra
});

describe('the chat cap control', () => {
  const states = (rows: CommandRowLike[], chatCap: number | null = null) =>
    controlStates(
      rows,
      'nuc',
      {
        at: AT,
        paused: false,
        limit: 5,
        cap: 40,
        chatCap,
        notify: undefined
      },
      NOW
    ).chatCap;

  it('is idle without a row', () => {
    expect(states([])).toEqual({ state: 'idle' });
  });

  it('is pending until the host acks it', () => {
    expect(
      states([row(1, 'chat-cap', 'pending', { args: { value: 50 } })])
    ).toEqual({ state: 'pending', kind: 'chat-cap' });
  });

  it('is done once applied, since the host reports no chat cap to wait for', () => {
    expect(
      states([row(1, 'chat-cap', 'applied', { args: { value: 50 } })])
    ).toEqual({ state: 'idle' });
  });

  it('waits for the cap the host publishes on its job line', () => {
    const applied = [row(1, 'chat-cap', 'applied', { args: { value: 50 } })];
    expect(states(applied, 30)).toEqual({
      state: 'pending',
      kind: 'chat-cap'
    });
    expect(states(applied, 50)).toEqual({ state: 'idle' });
  });

  it('shows a refusal with its note', () => {
    expect(
      states([row(1, 'chat-cap', 'refused', { note: 'bad value' })])
    ).toEqual({ state: 'refused', kind: 'chat-cap', note: 'bad value' });
  });

  it('is its own control, apart from the effort cap', () => {
    const all = controlStates(
      [row(1, 'chat-cap', 'pending')],
      'nuc',
      {
        at: AT,
        paused: false,
        limit: 5,
        cap: 40,
        chatCap: null,
        notify: undefined
      },
      NOW
    );
    expect(all.chatCap.state).toBe('pending');
    expect(all.cap.state).toBe('idle');
  });
});

describe('appliedChatCap', () => {
  it('is the newest applied value on the host', () => {
    expect(
      appliedChatCap(
        [
          row(1, 'chat-cap', 'applied', { args: { value: 20 } }),
          row(3, 'chat-cap', 'applied', { args: { value: 45 } }),
          row(2, 'chat-cap', 'applied', { args: { value: 30 } })
        ],
        'nuc'
      )
    ).toBe(45);
  });

  it('skips refused, pending, other kinds, other hosts and rows without a value', () => {
    expect(
      appliedChatCap(
        [
          row(1, 'chat-cap', 'refused', { args: { value: 1 } }),
          row(2, 'chat-cap', 'pending', { args: { value: 2 } }),
          row(3, 'cap', 'applied', { args: { value: 3 } }),
          row(4, 'chat-cap', 'applied', { args: { value: 4 }, host: 'mac' }),
          row(5, 'chat-cap', 'applied', { args: {} })
        ],
        'nuc'
      )
    ).toBeNull();
  });

  it('keeps a value of zero', () => {
    expect(
      appliedChatCap(
        [row(1, 'chat-cap', 'applied', { args: { value: 0 } })],
        'nuc'
      )
    ).toBe(0);
  });
});

describe('chatFileCommandStates', () => {
  const file = (
    id: number,
    event: number,
    status: string,
    extra: Partial<CommandRowLike> = {}
  ) => row(id, 'chat-file', status, { args: { thread: 't', event }, ...extra });

  it('keys each draft by its event id and takes the newest row', () => {
    const states = chatFileCommandStates(
      [file(1, 7, 'refused', { note: 'gone' }), file(2, 7, 'applied')],
      NOW
    );
    expect(states.get(chatFileKey(7))).toEqual({ state: 'applied', at: AT });
    expect(states.size).toBe(1);
  });

  it('keeps an applied draft long after the refusal window', () => {
    const late = NOW + 3 * REFUSED_SHOW_MS;
    expect(
      chatFileCommandStates([file(1, 7, 'applied')], late).get(chatFileKey(7))
    ).toEqual({ state: 'applied', at: AT });
  });

  it('lets a pending row and a refusal expire, but still says a row exists', () => {
    expect(
      chatFileCommandStates([file(1, 7, 'pending')], NOW).get(chatFileKey(7))
    ).toEqual({ state: 'pending' });
    expect(
      chatFileCommandStates(
        [file(1, 7, 'pending')],
        NOW + PENDING_MAX_MS + 1000
      ).get(chatFileKey(7))
    ).toEqual({ state: 'expired' });
    expect(
      chatFileCommandStates([file(1, 8, 'refused', { note: 'no' })], NOW).get(
        chatFileKey(8)
      )
    ).toMatchObject({ state: 'refused', note: 'no' });
    expect(
      chatFileCommandStates(
        [file(1, 8, 'refused', { note: 'no' })],
        NOW + REFUSED_SHOW_MS + 1000
      ).get(chatFileKey(8))
    ).toEqual({ state: 'expired' });
  });

  it('ignores other kinds and rows without an event', () => {
    expect(
      chatFileCommandStates(
        [row(1, 'merge', 'applied'), row(2, 'chat-file', 'applied')],
        NOW
      ).size
    ).toBe(0);
  });
});
