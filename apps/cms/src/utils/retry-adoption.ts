import { reportAdoptionStillFailing } from './report-adoption';

export type Outcome =
  | { retry?: undefined }
  | { retry: 'schema-not-ready' | 'lookup-failed'; error: unknown };

export const DONE: Outcome = {};

export const ADOPTION_RETRY_INTERVAL_MS = 30_000;
export const ADOPTION_RETRY_REPORT_AFTER_MS = 10 * 60_000;
export const ADOPTION_RETRY_SLOW_INTERVAL_MS = 5 * 60_000;

/**
 * Keys of the retry chains running, so one adoption never has two. On
 * `globalThis` because every config copy loads this module afresh.
 */
const KEY = Symbol.for('codeware.cms.adoptionRetries');

const running = (): Set<string> => {
  const held = globalThis as { [KEY]?: Set<string> };
  return (held[KEY] ??= new Set<string>());
};

/**
 * Adopt once and await it, so `onInit` holds the boot for the first attempt
 * only. When that is skipped, retry in the background until it is done: every
 * 30 s for the first 10 minutes, then every 5 minutes. Still failing at the
 * 10 minute mark is reported to Sentry, once. Timers are unref'd, so a
 * pending retry never holds the process open, and a chain already running
 * for `adoption` is not duplicated.
 */
export const adoptWithRetry = async (
  adoption: 'tenant' | 'platform',
  adoptOnce: () => Promise<Outcome>
): Promise<void> => {
  const first = await adoptOnce();
  if (!first.retry) {
    return;
  }

  const chains = running();
  if (chains.has(adoption)) {
    return;
  }
  chains.add(adoption);

  let last: Outcome = first;
  let elapsed = 0;
  let reported = false;

  const schedule = () => {
    const delay =
      elapsed < ADOPTION_RETRY_REPORT_AFTER_MS
        ? ADOPTION_RETRY_INTERVAL_MS
        : ADOPTION_RETRY_SLOW_INTERVAL_MS;

    setTimeout(async () => {
      elapsed += delay;

      try {
        last = await adoptOnce();
      } catch (error) {
        last = { retry: 'lookup-failed', error };
      }

      if (!last.retry) {
        chains.delete(adoption);
        return;
      }

      if (!reported && elapsed >= ADOPTION_RETRY_REPORT_AFTER_MS) {
        reported = true;
        reportAdoptionStillFailing(adoption, last.retry, last.error);
      }
      schedule();
    }, delay).unref();
  };

  schedule();
};
