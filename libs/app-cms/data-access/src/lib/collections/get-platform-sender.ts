import {
  PLATFORM_SENDER_NONE,
  type PlatformSender
} from '@codeware/shared/util/pure';
import type { BasePayload } from 'payload';

/**
 * Every platform email asks, so the value is re-read only this often; a change
 * in the platform settings applies within it
 */
const CACHE_TTL_MS = 30_000;

/** The read in flight or settled, shared by every email until it expires */
let current: { at: number; sender: Promise<PlatformSender> } | undefined;
/** The newest sender read, the fallback while the settings can't be read */
let lastRead: { seq: number; sender: PlatformSender } | undefined;
/** Orders the reads, so a slow older one never replaces a newer sender */
let reads = 0;

/**
 * Read the address and name the platform sends its own emails from, such as
 * password resets and signup confirmations, from the platform settings.
 *
 * Never throws. A failed read must not stop the email it is read for, so the
 * error is logged as a warning and the mail goes out from the last sender
 * read, or with neither part before any read succeeded. A failed read is not
 * cached, so the next email tries again. The read stays outside any request's
 * transaction on purpose: a failed query inside one would abort it.
 *
 * @param payload - Payload instance
 * @returns The trimmed address and name, each null when empty, missing or
 * unreadable; the caller applies the defaults
 */
export function getPlatformSender(
  payload: BasePayload
): Promise<PlatformSender> {
  if (current && Date.now() - current.at < CACHE_TTL_MS) {
    return current.sender;
  }

  const seq = ++reads;
  const entry = {
    at: Date.now(),
    sender: payload
      .find({
        collection: 'platform-settings',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        select: { emailName: true, emailAddress: true }
      })
      .then(
        ({ docs }): PlatformSender => {
          const sender = {
            address: docs[0]?.emailAddress?.trim() || null,
            name: docs[0]?.emailName?.trim() || null
          };
          if (!lastRead || lastRead.seq < seq) {
            lastRead = { seq, sender };
          }
          return sender;
        },
        (error: unknown): PlatformSender => {
          if (current === entry) {
            current = undefined;
          }
          const fallback = lastRead?.sender ?? PLATFORM_SENDER_NONE;
          payload.logger.warn(
            `[platformSender] Could not read platform settings, the email goes out from ${
              fallback.address ?? 'the default address'
            }: ${error instanceof Error ? error.message : String(error)}`
          );
          return fallback;
        }
      )
  };

  current = entry;
  return entry.sender;
}

/**
 * Forget the cached sender, so the next read goes to the settings; called by
 * the settings hook and specs. `reads` keeps counting, so a read in flight
 * from before the reset never shares a number with a newer one.
 */
export const resetPlatformSenderCache = (): void => {
  current = undefined;
  lastRead = undefined;
};
