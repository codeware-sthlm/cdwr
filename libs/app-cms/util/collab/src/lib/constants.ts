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

/** Largest accepted edit-family request body, in bytes. */
export const MAX_EDIT_BYTES = 512 * 1024;

/** Largest accepted sync-reply body, in bytes. */
export const MAX_SYNC_BYTES = 1024 * 1024;

/** Larger notify bodies go as base64 chunks in one `pg_notify` statement. */
export const NOTIFY_INLINE_BYTES = 7000;

/** Edit-family messages accepted per second from one sender. */
export const EDIT_RATE_LIMIT_PER_SECOND = 20;

/** Changes are batched for this long before they are sent. */
export const EDIT_DEBOUNCE_MS = 300;

/** A rich text field is sent after this long without typing. */
export const RICH_TEXT_QUIET_MS = 1500;

/** Each rank behind the first answers a sync request this much later. */
export const SYNC_REPLY_FALLBACK_MS = 1500;

/** A failed edit send is retried after this long. */
export const EDIT_RETRY_MS = 5000;

/** A new edit sync takes form changes as the baseline for this long. */
export const EDIT_SETTLE_MS = 1500;

/** A field shows who edited it for this long. */
export const EDIT_BADGE_MS = 5000;

export const roomKey = (
  tenant: string | number,
  collection: string,
  id: string | number
): string => `${tenant}:${collection}:${id}`;
