import { SHOWCASE_MAIL_SINK_DEFAULT } from '@codeware/shared/util/pure';
import type { BasePayload } from 'payload';

/**
 * Every showcase send asks, so the value is re-read only this often; a change
 * in the platform settings applies within it
 */
const CACHE_TTL_MS = 30_000;

/** The read in flight or settled, shared by every send until it expires */
let current: { at: number; sink: Promise<string> } | undefined;
/** The last sink read, the fallback while the settings can't be read */
let lastRead: string | undefined;

/**
 * Read the mailbox every email of a showcase app goes to, from the platform
 * settings.
 *
 * Never throws. A failed read must not stop the email it is read for, so the
 * error is logged as a warning and the mail goes to the last sink read, or to
 * the default before any read succeeded. A failed read is not cached, so the
 * next send tries again. The read stays outside any request's transaction on
 * purpose: a failed query inside one would abort it.
 *
 * @param payload - Payload instance
 * @returns The trimmed sink, or the default when it is empty or missing
 */
export function getShowcaseMailSink(payload: BasePayload): Promise<string> {
  if (current && Date.now() - current.at < CACHE_TTL_MS) {
    return current.sink;
  }

  const entry = {
    at: Date.now(),
    sink: payload
      .find({
        collection: 'platform-settings',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        select: { showcaseMailSink: true }
      })
      .then(
        ({ docs }) => {
          lastRead =
            docs[0]?.showcaseMailSink?.trim() || SHOWCASE_MAIL_SINK_DEFAULT;
          return lastRead;
        },
        (error: unknown) => {
          if (current === entry) {
            current = undefined;
          }
          const fallback = lastRead ?? SHOWCASE_MAIL_SINK_DEFAULT;
          payload.logger.warn(
            `[showcaseMailSink] Could not read platform settings, the email goes to ${fallback}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return fallback;
        }
      )
  };

  current = entry;
  return entry.sink;
}

/** Forget the cached sink; for specs */
export const resetShowcaseMailSinkCache = (): void => {
  current = undefined;
  lastRead = undefined;
};
