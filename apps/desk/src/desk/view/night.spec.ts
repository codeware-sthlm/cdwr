import { describe, expect, it } from 'vitest';

import type { FlowSegmentRow } from '../../supabase';

import {
  NIGHT_HOURS,
  nightBandsOf,
  nightMarks,
  nightPercent,
  nightRows,
  nightWindow
} from './night';

// A Wednesday, 11:00 in Stockholm (CET)
const NOW = new Date('2026-12-09T10:00:00Z');
const H = 36e5;

const ago = (h: number, now = NOW) =>
  new Date(now.getTime() - h * H).toISOString();

const seg = (
  ticket: string,
  phase: FlowSegmentRow['phase'],
  from: number,
  to: number | null
): FlowSegmentRow => ({
  ticket,
  phase,
  started_at: ago(from),
  ended_at: to === null ? null : ago(to),
  actor: 'agent'
});

const labels = (now: Date) => nightMarks(now).map((m) => m.label);

describe('nightWindow', () => {
  it('is the 12 hours ending now', () => {
    expect(nightWindow(NOW)).toEqual({
      start: NOW.getTime() - NIGHT_HOURS * H,
      end: NOW.getTime()
    });
  });
});

describe('nightRows', () => {
  const segments = [
    seg('COD-1', 'working', 20, 6),
    seg('COD-1', 'review', 6, 2),
    seg('COD-1', 'done', 2, null),
    seg('COD-2', 'working', 5, null),
    // Entirely before the window
    seg('COD-3', 'working', 30, 20),
    seg('COD-3', 'done', 20, null),
    // Queued since before the window, never moved in it
    seg('COD-4', 'queued', 40, null),
    // Closed inside the window: a move with no bar of its own
    seg('COD-5', 'review', 30, 1),
    seg('COD-5', 'closed', 1, null),
    // Moved exactly at the window's start
    seg('COD-6', 'queued', 20, 12),
    seg('COD-6', 'working', 12, 11),
    seg('COD-6', 'left', 11, null)
  ];

  it('counts a close and a move at the window start as moves', () => {
    expect(nightRows(segments, NOW).map((r) => r.ticket)).toEqual([
      'COD-5',
      'COD-1',
      'COD-2',
      'COD-6'
    ]);
  });

  it('clips bars at the window edges', () => {
    const row = nightRows(segments, NOW).find((r) => r.ticket === 'COD-1');
    expect(row?.bars[0]).toEqual({
      start: NOW.getTime() - 12 * H,
      end: NOW.getTime() - 6 * H,
      group: 'working',
      open: false
    });
  });

  it('keeps a segment open that ends at now', () => {
    const row = nightRows(segments, NOW).find((r) => r.ticket === 'COD-2');
    expect(row?.bars).toEqual([
      {
        start: NOW.getTime() - 5 * H,
        end: NOW.getTime(),
        group: 'working',
        open: true
      }
    ]);
  });

  it('marks the ticket done inside the window', () => {
    const row = nightRows(segments, NOW).find((r) => r.ticket === 'COD-1');
    expect(row?.done).toBe(NOW.getTime() - 2 * H);
  });

  it('drops a ticket before the window or one that only sat in it, the latest move first', () => {
    const tickets = nightRows(segments, NOW).map((r) => r.ticket);
    expect(tickets).not.toContain('COD-3');
    expect(tickets).not.toContain('COD-4');
    expect(tickets.indexOf('COD-1')).toBeLessThan(tickets.indexOf('COD-2'));
  });
});

describe('nightBandsOf', () => {
  it('clips the night to the window', () => {
    // 23:00 to 11:00 in CET: the night is 22:00Z to 06:00Z
    expect(nightBandsOf(NOW)).toEqual([
      {
        start: Date.parse('2026-12-08T22:00:00Z'),
        end: Date.parse('2026-12-09T06:00:00Z')
      }
    ]);
  });

  it('is empty in daytime', () => {
    expect(nightBandsOf(new Date('2026-12-09T20:00:00Z'))).toEqual([]);
  });

  it('follows the clock change', () => {
    // 22:00 CET to 07:00 CEST is 8 hours long on the night clocks go forward
    const [band] = nightBandsOf(new Date('2026-03-29T07:00:00Z'));
    expect(band).toEqual({
      start: Date.parse('2026-03-28T21:00:00Z'),
      end: Date.parse('2026-03-29T05:00:00Z')
    });
  });
});

describe('nightMarks', () => {
  it('marks every even hour with its label', () => {
    expect(labels(NOW)).toEqual([
      '00:00',
      '02:00',
      '04:00',
      '06:00',
      '08:00',
      '10:00'
    ]);
    expect(nightMarks(NOW)[0].at).toBe(Date.parse('2026-12-08T23:00:00Z'));
  });

  it('keeps every mark inside the window and in order', () => {
    const w = nightWindow(NOW);
    const at = nightMarks(NOW).map((m) => m.at);
    expect(at.every((t) => t >= w.start && t <= w.end)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('skips the hour the clocks jump over', () => {
    expect(labels(new Date('2026-03-29T07:00:00Z'))).toEqual([
      '20:00',
      '22:00',
      '00:00',
      '04:00',
      '06:00',
      '08:00'
    ]);
  });

  it('marks the hour the clocks repeat once', () => {
    const marks = nightMarks(new Date('2026-10-25T07:00:00Z'));
    expect(marks.map((m) => m.label)).toEqual([
      '22:00',
      '00:00',
      '02:00',
      '04:00',
      '06:00',
      '08:00'
    ]);
    expect(new Set(marks.map((m) => m.at)).size).toBe(marks.length);
  });
});

describe('nightPercent', () => {
  const w = nightWindow(NOW);

  it('places an instant in the window', () => {
    expect(nightPercent(w.start, w)).toBe(0);
    expect(nightPercent(w.start + 6 * H, w)).toBe(50);
    expect(nightPercent(w.end, w)).toBe(100);
  });

  it('clamps outside it', () => {
    expect(nightPercent(w.start - H, w)).toBe(0);
    expect(nightPercent(w.end + H, w)).toBe(100);
  });
});
