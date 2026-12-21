import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createThrottle } from './throttle';

describe('createThrottle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the first value at once', () => {
    const send = vi.fn();
    createThrottle<number>(send).push(1);
    expect(send).toHaveBeenCalledWith(1);
  });

  it('sends the latest value at the end of the interval', () => {
    const send = vi.fn();
    const throttle = createThrottle<number>(send, 50);
    throttle.push(1);
    throttle.push(2);
    throttle.push(3);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(49);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(3);
  });

  it('sends again at once after a quiet interval', () => {
    const send = vi.fn();
    const throttle = createThrottle<number>(send, 50);
    throttle.push(1);
    vi.advanceTimersByTime(60);
    throttle.push(2);
    expect(send).toHaveBeenLastCalledWith(2);
  });

  it('sends at most 20 times in a second of 100 pushes', () => {
    const send = vi.fn();
    const throttle = createThrottle<number>(send);
    for (let i = 0; i < 100; i++) {
      throttle.push(i);
      if (i < 99) vi.advanceTimersByTime(10);
    }
    expect(send.mock.calls.length).toBeLessThanOrEqual(20);
    expect(send.mock.calls.length).toBeGreaterThan(10);
  });

  it('cancel drops the kept value', () => {
    const send = vi.fn();
    const throttle = createThrottle<number>(send, 50);
    throttle.push(1);
    throttle.push(2);
    throttle.cancel();
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('flush sends the kept value now', () => {
    const send = vi.fn();
    const throttle = createThrottle<number>(send, 50);
    throttle.push(1);
    throttle.push(2);
    throttle.flush();
    expect(send).toHaveBeenLastCalledWith(2);
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
