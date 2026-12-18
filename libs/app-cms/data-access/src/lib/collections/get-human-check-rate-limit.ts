import { DEFAULT_RATE_LIMIT } from '@codeware/shared/util/human-check';
import type { BasePayload } from 'payload';

/** What applies before any read succeeded, and when the row holds no usable value */
export const HUMAN_CHECK_RATE_LIMIT_DEFAULT = DEFAULT_RATE_LIMIT;

/**
 * Every public submission asks, so the value is re-read only this often; a
 * change in the platform settings applies within it
 */
const CACHE_TTL_MS = 30_000;

/** The read in flight or settled, shared by every submission until it expires */
let current: { at: number; limit: Promise<number> } | undefined;
/** The newest limit read, the fallback while the settings can't be read */
let lastRead: { seq: number; limit: number } | undefined;
/** Orders the reads, so a slow older one never replaces a newer limit */
let reads = 0;
/** The first read number after the last reset; an older read started before it */
let since = 1;

/**
 * Read how many submissions one address may send to a public endpoint in a
 * window, from the platform settings.
 *
 * Never throws. A failed read must not stop the submission it is read for, so
 * the error is logged as a warning and the limit is the last one read, or the
 * default before any read succeeded. A failed read is not cached, so the next
 * submission tries again. The read stays outside any request's transaction on
 * purpose: a failed query inside one would abort it.
 *
 * @param payload - Payload instance
 * @returns The limit; the default when the field is empty, not a whole number
 * or below 1
 */
export function getHumanCheckRateLimit(payload: BasePayload): Promise<number> {
  if (current && Date.now() - current.at < CACHE_TTL_MS) {
    return current.limit;
  }

  const seq = ++reads;
  const entry = {
    at: Date.now(),
    limit: payload
      .find({
        collection: 'platform-settings',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        select: { humanCheckRateLimit: true }
      })
      .then(
        ({ docs }): number => {
          const value = docs[0]?.humanCheckRateLimit;
          const limit =
            typeof value === 'number' && Number.isInteger(value) && value >= 1
              ? value
              : HUMAN_CHECK_RATE_LIMIT_DEFAULT;
          // A read from before a settings save holds the old value
          if (seq >= since && (!lastRead || lastRead.seq < seq)) {
            lastRead = { seq, limit };
          }
          return limit;
        },
        (error: unknown): number => {
          if (current === entry) {
            current = undefined;
          }
          const fallback = lastRead?.limit ?? HUMAN_CHECK_RATE_LIMIT_DEFAULT;
          payload.logger.warn(
            `[humanCheckRateLimit] Could not read platform settings, the limit is ${fallback}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return fallback;
        }
      )
  };

  current = entry;
  return entry.limit;
}

/**
 * Forget the cached limit, so the next read goes to the settings; called by
 * the settings hook and specs. `reads` keeps counting, so a read in flight
 * from before the reset never shares a number with a newer one, and never
 * becomes the fallback.
 */
export const resetHumanCheckRateLimitCache = (): void => {
  current = undefined;
  lastRead = undefined;
  since = reads + 1;
};
