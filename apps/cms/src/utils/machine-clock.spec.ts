/** @jest-environment node */
import { clockGap, sleptBetween } from './machine-clock';

describe('machine clock', () => {
  it('counts the wall time the process did not run between two readings', () => {
    const before = clockGap(1_000_000, 100);
    // 20 s on the process's clock, 2020 s on the wall: 2000 s asleep
    const after = clockGap(3_020_000, 120);

    expect(sleptBetween(before, after)).toBe(2000);
  });

  it('is 0 for a machine that stayed awake', () => {
    expect(
      sleptBetween(clockGap(1_000_000, 100), clockGap(1_020_000, 120))
    ).toBe(0);
  });

  it('never goes below 0 when the clocks drift apart', () => {
    expect(
      sleptBetween(clockGap(1_000_000, 100), clockGap(1_019_000, 120))
    ).toBe(0);
  });
});
