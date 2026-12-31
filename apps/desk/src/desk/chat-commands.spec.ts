import { describe, expect, it } from 'vitest';

import {
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS,
  chatFileCommandStates,
  chatFileKey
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
