import type { BasePayload, PayloadRequest } from 'payload';

/**
 * Read the name the platform signs its own emails with, such as password
 * resets and signup confirmations.
 *
 * The email name in the platform settings is the only source of the
 * platform's name in its emails; null means the mail is sent without one.
 *
 * Never throws. A failed read must not stop the email it is read for, so the
 * error is logged as a warning and the mail goes out unnamed.
 *
 * @param payload - Payload instance
 * @param options - `req`: the surrounding request, so the read joins its transaction
 * @returns The trimmed name, or null when it is empty, missing or unreadable
 */
export async function getPlatformEmailName(
  payload: BasePayload,
  options: { req?: Partial<PayloadRequest> } = {}
): Promise<string | null> {
  const { req } = options;

  try {
    const { docs } = await payload.find({
      collection: 'platform-settings',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { emailName: true },
      req
    });
    return docs[0]?.emailName?.trim() || null;
  } catch (error) {
    payload.logger.warn(
      `[platformEmailName] Could not read platform settings, the email goes out without a name: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}
