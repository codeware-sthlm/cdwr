/** Collections whose admin documents show live presence. */
export const COLLAB_COLLECTIONS = ['pages', 'posts'] as const;

export type CollabCollection = (typeof COLLAB_COLLECTIONS)[number];

export const isCollabCollection = (value: string): value is CollabCollection =>
  (COLLAB_COLLECTIONS as readonly string[]).includes(value);

/** A tab resends its whole state this often. */
export const HEARTBEAT_MS = 10_000;

/** A peer is dropped after no message for this long. */
export const PEER_TTL_MS = 15_000;

/** No input for this long marks a tab idle. */
export const IDLE_MS = 120_000;

/** Minimum gap between pointer messages (20 per second). */
export const POINTER_INTERVAL_MS = 50;

/** A hidden tab closes its connection after this long. */
export const HIDDEN_CLOSE_MS = 300_000;

/** Keep-alive ping interval on the stream. */
export const PING_MS = 15_000;

/** Largest accepted request body. */
export const MAX_BODY_BYTES = 1024;

/** Messages accepted per second from one sender. */
export const RATE_LIMIT_PER_SECOND = 25;

export const roomKey = (
  tenant: string | number,
  collection: string,
  id: string | number
): string => `${tenant}:${collection}:${id}`;
