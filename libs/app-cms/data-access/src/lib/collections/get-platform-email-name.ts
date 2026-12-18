import type { BasePayload } from 'payload';

import { getPlatformSender } from './get-platform-sender';

/**
 * Read the name the platform signs its own emails with, such as password
 * resets and signup confirmations.
 *
 * The name half of the platform sender, read through the same cache; null
 * means the mail is sent without one. Never throws.
 *
 * @param payload - Payload instance
 * @returns The trimmed name, or null when it is empty, missing or unreadable
 */
export async function getPlatformEmailName(
  payload: BasePayload
): Promise<string | null> {
  return (await getPlatformSender(payload)).name;
}
