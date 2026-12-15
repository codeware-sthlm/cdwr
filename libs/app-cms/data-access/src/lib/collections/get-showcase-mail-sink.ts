import { SHOWCASE_MAIL_SINK_DEFAULT } from '@codeware/shared/util/pure';
import type { BasePayload } from 'payload';

/**
 * Every showcase send asks, so the value is re-read only this often; a change
 * in the platform settings applies within it
 */
const CACHE_TTL_MS = 30_000;

let cached: { at: number; sink: string } | undefined;

/**
 * Read the mailbox every email of a showcase app goes to, from the platform
 * settings.
 *
 * Never throws. A failed read must not stop the email it is read for, so the
 * error is logged as a warning and the mail goes to the default sink. A failed
 * read is not cached, so the next send tries again. The read stays outside any
 * request's transaction on purpose: a failed query inside one would abort it.
 *
 * @param payload - Payload instance
 * @returns The trimmed sink, or the default when it is empty, missing or
 *   unreadable
 */
export async function getShowcaseMailSink(
  payload: BasePayload
): Promise<string> {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.sink;
  }

  const at = Date.now();
  try {
    const { docs } = await payload.find({
      collection: 'platform-settings',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { showcaseMailSink: true }
    });
    const sink =
      docs[0]?.showcaseMailSink?.trim() || SHOWCASE_MAIL_SINK_DEFAULT;
    cached = { at, sink };
    return sink;
  } catch (error) {
    payload.logger.warn(
      `[showcaseMailSink] Could not read platform settings, the email goes to ${SHOWCASE_MAIL_SINK_DEFAULT}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return SHOWCASE_MAIL_SINK_DEFAULT;
  }
}

/** Forget the cached sink; for specs */
export const resetShowcaseMailSinkCache = (): void => {
  cached = undefined;
};
