/**
 * Payload plugin targets.
 *
 * These targets are dedicated to Payload actions.
 *
 * **Note:** `generate` is aliased to `gen` to avoid conflict with native `nx generate`.
 */
export const payloadTargets = ['gen', 'payload', 'payload-graphql'] as const;

/**
 * Payload plugin targets.
 *
 * These targets are dedicated to Payload actions.
 *
 * **Note:** `generate` is aliased to `gen` to avoid conflict with native `nx generate`.
 */
export type PayloadTarget = (typeof payloadTargets)[number];
