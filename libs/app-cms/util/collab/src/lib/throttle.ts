import { POINTER_INTERVAL_MS } from './constants';

type Clock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: never) => void;
};

const defaultClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>)
};

/**
 * Sends the first value at once, then at most one value per interval: values
 * pushed meanwhile are replaced by the latest, sent when the interval ends.
 */
export const createThrottle = <T>(
  send: (value: T) => void,
  intervalMs: number = POINTER_INTERVAL_MS,
  clock: Clock = defaultClock
) => {
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let pending: { value: T } | null = null;
  let timer: unknown = null;

  const emit = (value: T) => {
    lastSentAt = clock.now();
    send(value);
  };

  const clearTimer = () => {
    if (timer !== null) {
      clock.clearTimeout(timer as never);
      timer = null;
    }
  };

  return {
    push(value: T) {
      const wait = lastSentAt + intervalMs - clock.now();
      if (wait <= 0 && timer === null) {
        emit(value);
        return;
      }
      pending = { value };
      if (timer === null) {
        timer = clock.setTimeout(
          () => {
            timer = null;
            const next = pending;
            pending = null;
            if (next) emit(next.value);
          },
          Math.max(wait, 0)
        );
      }
    },
    /** Sends the kept value now, if any. */
    flush() {
      clearTimer();
      const next = pending;
      pending = null;
      if (next) emit(next.value);
    },
    /** Drops the kept value. */
    cancel() {
      clearTimer();
      pending = null;
    }
  };
};
