import { SYNC_REPLY_FALLBACK_MS } from './constants';

/**
 * How long this tab waits before answering a sync request. The other tabs
 * (the requester excluded) are ranked by id; rank 0 answers at once and each
 * further rank steps in later if nobody has answered. A tab missing from the
 * list counts as last.
 */
export const syncReplyDelay = (
  ownTab: string,
  roomTabs: string[],
  requesterTab: string
): number => {
  const others = roomTabs.filter((tab) => tab !== requesterTab).sort();
  const rank = others.indexOf(ownTab);
  return (rank === -1 ? others.length : rank) * SYNC_REPLY_FALLBACK_MS;
};
