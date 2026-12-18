/** What the platform sends from when Platform Settings holds no address */
export const PLATFORM_SENDER_ADDRESS_DEFAULT = 'no-reply@localhost';

/**
 * The platform's own sender, read from Platform Settings.
 * A null field means the fallback applies.
 */
export type PlatformSender = { address: string | null; name: string | null };

/** No sender read: the caller applies the defaults */
export const PLATFORM_SENDER_NONE: PlatformSender = {
  address: null,
  name: null
};
