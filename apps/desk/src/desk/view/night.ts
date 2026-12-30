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

/** When a row last moved inside the window: its newest bar start or Done, or null when it only sat */
const movedAt = (r: FlowRow, w: Span): number | null => {
  const times = [
    ...r.bars.map((b) => b.start).filter((t) => t > w.start),
    ...(r.done === null ? [] : [r.done])
  ];
  return times.length ? Math.max(...times) : null;
};

/** Tickets that moved in the window, as the Flow timeline has them, the latest move first */
export const nightRows = (
  segments: readonly FlowSegmentRow[],
  now: Date
): FlowRow[] => {
  const w = nightWindow(now);
  return timelineRows(segments, now, w)
    .flatMap((r) => {
      const at = movedAt(r, w);
      return at === null ? [] : [{ r, at }];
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
