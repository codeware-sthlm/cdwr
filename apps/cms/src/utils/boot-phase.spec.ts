/** @jest-environment node */
import { endSeed, resetSeedPhase, seedRunning, startSeed } from './boot-phase';

describe('boot phase', () => {
  afterEach(() => {
    resetSeedPhase();
  });

  it('is not running before the seed starts', () => {
    expect(seedRunning()).toBe(false);
  });

  it('runs between start and end', () => {
    startSeed();
    expect(seedRunning()).toBe(true);

    endSeed();
    expect(seedRunning()).toBe(false);
  });

  it('keeps running while an overlapping seed has not ended', () => {
    startSeed();
    startSeed();
    endSeed();

    expect(seedRunning()).toBe(true);
  });

  it('never counts below zero', () => {
    endSeed();
    startSeed();

    expect(seedRunning()).toBe(true);
  });

  it('is shared through globalThis, so another bundle reads the same count', () => {
    startSeed();

    expect(
      (globalThis as Record<symbol, unknown>)[
        Symbol.for('cdwr.cms.bootPhase.seed')
      ]
    ).toBe(1);
  });
});
