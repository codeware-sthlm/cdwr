import { describe, expect, it } from 'vitest';

import {
  SPLIT_START,
  clampSplit,
  jumpSplit,
  splitFromPointer,
  splitKey
} from './use-split';

describe('use-split', () => {
  it('opens at the middle and keeps a position within 0–100', () => {
    expect(SPLIT_START).toBe(50);
    expect(clampSplit(-3)).toBe(0);
    expect(clampSplit(42)).toBe(42);
    expect(clampSplit(120)).toBe(100);
  });

  it('jumps from the middle to all before, and between the ends', () => {
    expect(jumpSplit(50)).toBe(100);
    expect(jumpSplit(20)).toBe(100);
    expect(jumpSplit(100)).toBe(0);
    expect(jumpSplit(0)).toBe(100);
    expect(jumpSplit(70)).toBe(0);
  });

  it('reads the position under the pointer, clamped to the split', () => {
    const rect = { left: 100, width: 400 };
    expect(splitFromPointer(300, rect)).toBe(50);
    expect(splitFromPointer(200, rect)).toBe(25);
    expect(splitFromPointer(50, rect)).toBe(0);
    expect(splitFromPointer(900, rect)).toBe(100);
    expect(splitFromPointer(300, { left: 0, width: 0 })).toBe(SPLIT_START);
  });

  it('moves with the arrows, further with Shift, and to the ends with Home and End', () => {
    expect(splitKey('ArrowLeft', false, 50)).toBe(45);
    expect(splitKey('ArrowRight', false, 50)).toBe(55);
    expect(splitKey('ArrowLeft', true, 50)).toBe(30);
    expect(splitKey('ArrowRight', true, 90)).toBe(100);
    expect(splitKey('ArrowLeft', false, 2)).toBe(0);
    expect(splitKey('ArrowUp', false, 50)).toBe(55);
    expect(splitKey('ArrowDown', false, 50)).toBe(45);
    expect(splitKey('PageUp', false, 50)).toBe(70);
    expect(splitKey('PageDown', false, 50)).toBe(30);
    expect(splitKey('Home', false, 50)).toBe(0);
    expect(splitKey('End', false, 50)).toBe(100);
    expect(splitKey(' ', false, 50)).toBeNull();
    expect(splitKey('j', false, 50)).toBeNull();
  });
});
