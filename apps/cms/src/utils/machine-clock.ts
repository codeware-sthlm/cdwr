/**
 * How far the wall clock has run ahead of the process's own clock, in seconds.
 *
 * `process.uptime()` stops while Fly suspends the machine, the wall clock does
 * not, so the gap grows by exactly the time the process slept. Two readings
 * tell how long it slept in between.
 */
export const clockGap = (
  now: number = Date.now(),
  uptimeSeconds: number = process.uptime()
): number => now / 1000 - uptimeSeconds;

/** The seconds slept between two readings of `clockGap`, never below 0 */
export const sleptBetween = (earlier: number, later: number): number =>
  Math.max(0, Math.round(later - earlier));
