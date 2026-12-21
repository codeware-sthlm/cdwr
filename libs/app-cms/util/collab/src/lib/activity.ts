import { IDLE_MS } from './constants';

export const isIdle = (
  lastInputAt: number,
  now: number,
  idleMs: number = IDLE_MS
): boolean => now - lastInputAt >= idleMs;
