import type { FlowSegmentRow } from '../../supabase';
import { HOUR_MS } from '../format';

import {
  type FlowRow,
  type Span,
  daysIn,
  nightBandsIn,
  stockholmAt,
  timelineRows
} from './flow';

// The numbers of the Night tab: the last 12 hours, where the Flow timeline zooms in

/** How far back the tab looks, in hours */
export const NIGHT_HOURS = 12;

/** The marks run every this many hours of the Stockholm clock */
const MARK_EVERY = 2;

/** The 12 hours ending now */
export const nightWindow = (now: Date): Span => ({
  start: now.getTime() - NIGHT_HOURS * HOUR_MS,
  end: now.getTime()
});

/** When each ticket last started a phase inside the window, `done`, `closed` and `left` included */
const movedAt = (
  segments: readonly FlowSegmentRow[],
  w: Span
): Map<string, number> => {
  const moved = new Map<string, number>();
  for (const s of segments) {
    const t = Date.parse(s.started_at);
    if (t >= w.start && t <= w.end)
      moved.set(s.ticket, Math.max(t, moved.get(s.ticket) ?? t));
  }
  return moved;
};

/** Tickets that moved in the window, as the Flow timeline has them, the latest move first */
export const nightRows = (
  segments: readonly FlowSegmentRow[],
  now: Date
): FlowRow[] => {
  const w = nightWindow(now);
  const moved = movedAt(segments, w);
  return timelineRows(segments, now, w)
    .flatMap((r) => {
      const at = moved.get(r.ticket);
      return at === undefined ? [] : [{ r, at }];
    })
    .sort((a, b) => b.at - a.at || a.r.ticket.localeCompare(b.r.ticket))
    .map(({ r }) => r);
};

/** The part of the window between 22:00 and 07:00 Stockholm time, clipped */
export const nightBandsOf = (now: Date): Span[] =>
  nightBandsIn(nightWindow(now));

/** The even Stockholm hours inside the window, labelled `HH:00` */
export const nightMarks = (now: Date): { at: number; label: string }[] => {
  const w = nightWindow(now);
  return daysIn(w)
    .flatMap((day) =>
      Array.from({ length: 24 / MARK_EVERY }, (_, i) => i * MARK_EVERY).flatMap(
        (hour) => {
          const t = stockholmAt(day.y, day.m, day.d, hour);
          return t !== null && t >= w.start && t <= w.end
            ? [{ at: t, label: `${String(hour).padStart(2, '0')}:00` }]
            : [];
        }
      )
    )
    .sort((a, b) => a.at - b.at);
};

/** Where an instant sits in the window, 0 to 100, clamped */
export const nightPercent = (t: number, w: Span): number =>
  Math.min(100, Math.max(0, ((t - w.start) / (w.end - w.start)) * 100));
