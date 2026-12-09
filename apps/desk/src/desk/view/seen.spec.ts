import { describe, expect, it } from 'vitest';

import type { ActivityPayload } from '../../supabase';

import {
  ACTIVITY_MARK,
  SEEN_THROTTLE_MS,
  effectiveMark,
  newestAgentAt,
  seenToSend,
  unseenAgentRows
} from './seen';

const at = (when: string): number => Date.parse(when.replace(' ', 'T'));

const row = (when: string, actor: string) => ({
  when,
  ticket: 'COD-1',
  actor,
  change: 'moved it'
});

const feed = (rows: ActivityPayload['rows']): ActivityPayload => ({
  updated: '2026-10-29 12:00',
  header: '',
  dropped: '',
  rows
});

const mixed = feed([
  row('2026-10-29 09:00', 'agent'),
  row('2026-10-29 10:00', 'scheduler'),
  row('2026-10-29 11:00', 'Håkan')
]);

describe('effectiveMark', () => {
  const marks = [{ key: ACTIVITY_MARK, at: '2026-10-29T08:00:00.000Z' }];

  it('takes the later of the activity row and the stored time', () => {
    expect(effectiveMark(marks, '2026-10-01T00:00:00.000Z')).toBe(
      Date.parse('2026-10-29T08:00:00.000Z')
    );
    expect(effectiveMark(marks, '2026-10-29T09:00:00.000Z')).toBe(
      Date.parse('2026-10-29T09:00:00.000Z')
    );
  });

  it('falls back to the stored time without the row', () => {
    const stored = '2026-10-28T08:00:00.000Z';
    expect(effectiveMark([], stored)).toBe(Date.parse(stored));
    expect(effectiveMark(null, stored)).toBe(Date.parse(stored));
    expect(
      effectiveMark([{ key: 'other', at: '2026-10-29T08:00:00.000Z' }], stored)
    ).toBe(Date.parse(stored));
  });

  it('is null with no mark or one that does not parse', () => {
    expect(effectiveMark(null, null)).toBeNull();
    expect(effectiveMark([], 'not a time')).toBeNull();
  });
});

describe('newestAgentAt', () => {
  it('is the newest row of the agent or the scheduler', () => {
    expect(newestAgentAt(mixed)).toBe(at('2026-10-29 10:00'));
  });

  it('is null without activity or an agent row', () => {
    expect(newestAgentAt(null)).toBeNull();
    expect(newestAgentAt(feed([row('2026-10-29 11:00', 'Håkan')]))).toBeNull();
  });
});

describe('unseenAgentRows', () => {
  it('counts the agent rows strictly newer than the mark', () => {
    expect(unseenAgentRows(mixed, at('2026-10-29 08:00'))).toBe(2);
    expect(unseenAgentRows(mixed, at('2026-10-29 09:00'))).toBe(1);
    expect(unseenAgentRows(mixed, at('2026-10-29 10:00'))).toBe(0);
  });

  it('is null while the activity or the mark is unknown', () => {
    expect(unseenAgentRows(null, at('2026-10-29 08:00'))).toBeNull();
    expect(unseenAgentRows(mixed, null)).toBeNull();
  });
});

describe('seenToSend', () => {
  const now = at('2026-10-29 12:00');
  const newest = new Date(at('2026-10-29 10:00')).toISOString();

  it('sends the newest agent row at once when it is later than the mark', () => {
    expect(seenToSend(mixed, at('2026-10-29 09:00'), null, now)).toEqual({
      at: newest,
      waitMs: 0
    });
  });

  it('sends with no mark at all', () => {
    expect(seenToSend(mixed, null, null, now)?.at).toBe(newest);
  });

  it('sends nothing when the mark is at or past the newest agent row', () => {
    expect(seenToSend(mixed, at('2026-10-29 10:00'), null, now)).toBeNull();
    expect(seenToSend(mixed, at('2026-10-29 11:00'), null, now)).toBeNull();
  });

  it('sends nothing without activity or an agent row', () => {
    expect(seenToSend(null, null, null, now)).toBeNull();
    expect(
      seenToSend(feed([row('2026-10-29 11:00', 'Håkan')]), null, null, now)
    ).toBeNull();
  });

  it('waits out the rest of the minute after a send', () => {
    expect(seenToSend(mixed, null, now - 20_000, now)?.waitMs).toBe(
      SEEN_THROTTLE_MS - 20_000
    );
    expect(seenToSend(mixed, null, now - SEEN_THROTTLE_MS, now)?.waitMs).toBe(
      0
    );
  });
});
