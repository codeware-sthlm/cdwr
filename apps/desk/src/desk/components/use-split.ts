import { useState } from 'react';

/** Where a card's split line opens, in % from the left */
export const SPLIT_START = 50;
/** How far ← and → move the line, and with Shift */
const STEP = 5;
const BIG_STEP = 20;

/** A position kept within the stage, 0–100 */
export const clampSplit = (pos: number): number =>
  Math.min(100, Math.max(0, pos));

/** Space jumps to an end: from the middle or left of it to all before, else to all after */
export const jumpSplit = (pos: number): number => (pos <= 50 ? 100 : 0);

/** The position under a pointer, as a share of the split's width */
export const splitFromPointer = (
  clientX: number,
  rect: { left: number; width: number }
): number =>
  rect.width > 0
    ? clampSplit(((clientX - rect.left) / rect.width) * 100)
    : SPLIT_START;

/** Where a key on the handle moves the line, as a slider's keys do; null for a key the handle leaves alone */
export const splitKey = (
  key: string,
  shift: boolean,
  pos: number
): number | null => {
  const step = shift ? BIG_STEP : STEP;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampSplit(pos - step);
    case 'ArrowRight':
    case 'ArrowUp':
      return clampSplit(pos + step);
    case 'PageDown':
      return clampSplit(pos - BIG_STEP);
    case 'PageUp':
      return clampSplit(pos + BIG_STEP);
    case 'Home':
      return 0;
    case 'End':
      return 100;
    default:
      return null;
  }
};

/**
 * The split line's position on the card on the stage, in % from the left: before shows left of it,
 * after right of it. The position belongs to the card it was set on, so each card opens at the middle
 */
export const useSplit = (ticket: string | null) => {
  const [kept, setKept] = useState<{ ticket: string; pos: number } | null>(
    null
  );
  const pos = kept && kept.ticket === ticket ? kept.pos : SPLIT_START;
  const set = (next: number) => {
    if (ticket) setKept({ ticket, pos: clampSplit(next) });
  };
  return { pos, set, jump: () => set(jumpSplit(pos)) };
};
