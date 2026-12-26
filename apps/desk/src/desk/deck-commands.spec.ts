import { describe, expect, it } from 'vitest';

import {
  type CommandRowLike,
  dismissBatchState,
  readyCommandStates
} from './commands';

const AT = '2026-12-26T10:00:00Z';
const NOW = Date.parse('2026-12-26T10:05:00Z');

const row = (
  id: number,
  kind: string,
  status: string,
  extra: Partial<CommandRowLike> = {}
): CommandRowLike => ({
  id,
  at: AT,
  args: { ticket: 'COD-5' },
  host: 'nuc',
  kind,
  status,
  applied_at: status === 'pending' ? null : AT,
  note: null,
  ...extra
});

describe('readyCommandStates', () => {
  it('keeps the newest Ready row of each ticket', () => {
    const rows = [
      row(1, 'ready', 'refused', { note: 'not open' }),
      row(2, 'ready', 'pending'),
      row(3, 'merge', 'pending'),
      row(4, 'ready', 'pending', { args: null })
    ];
    const states = readyCommandStates(rows, NOW);
    expect(states.get('COD-5')).toEqual({ state: 'pending' });
    expect(states.size).toBe(1);
  });
});

describe('dismissBatchState', () => {
  it('is null without a batch', () => {
    expect(dismissBatchState([row(1, 'ready', 'pending')], NOW)).toBeNull();
  });

  it('reads the newest batch, with the note of an applied one', () => {
    const rows = [
      row(1, 'dismiss-batch', 'pending', { args: { items: [] } }),
      row(2, 'dismiss-batch', 'applied', {
        args: { items: [] },
        note: 'COD-9 refused: started'
      })
    ];
    expect(dismissBatchState(rows, NOW)).toEqual({
      state: 'applied',
      at: AT,
      note: 'COD-9 refused: started'
    });
    expect(dismissBatchState(rows.slice(0, 1), NOW)).toEqual({
      state: 'pending'
    });
  });
});
