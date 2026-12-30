import type { ActivityPayload, DeskMarkRow } from '../../supabase';

import { activityRows } from './overview';

// The Activity page's seen mark: what the agent did since the page was last shown. Pure.

/** The `desk_marks` key of the Activity mark */
export const ACTIVITY_MARK = 'activity';

/** The localStorage key the mark lives under on a desk without a control token */
export const SEEN_STORAGE_KEY = 'desk-seen-activity';

/** How often the desk sends a mark at most */
export const SEEN_THROTTLE_MS = 60_000;

const timeOf = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
};

/**
 * The Activity mark in ms: the later of the `activity` row of `desk_marks` and the time kept in
 * localStorage (a desk without a token, a refused send, or before the migration lands); null when
 * neither is known
 */
export const effectiveMark = (
  marks: readonly DeskMarkRow[] | null,
  stored: string | null
): number | null => {
  const shared = timeOf(marks?.find((row) => row.key === ACTIVITY_MARK)?.at);
  const local = timeOf(stored);
  return shared === null
    ? local
    : local === null
      ? shared
      : Math.max(shared, local);
};

/** The time of the newest row the agent or the scheduler wrote; null without one */
export const newestAgentAt = (
  activity: ActivityPayload | null
): number | null =>
  activityRows(activity, Infinity).find((row) => row.who === 'agent')?.at ??
  null;

/** How many agent rows are newer than the mark; null while the activity or the mark is unknown */
export const unseenAgentRows = (
  activity: ActivityPayload | null,
  mark: number | null
): number | null =>
  activity === null || mark === null
    ? null
    : activityRows(activity, Infinity).filter(
        (row) => row.who === 'agent' && row.at > mark
      ).length;

/**
 * What to send while the Activity page is shown: the newest agent row's time as an ISO string, when it is later
 * than the mark, and `waitMs` until a send is allowed again (0 is now); null when there is nothing to send
 */
export const seenToSend = (
  activity: ActivityPayload | null,
  mark: number | null,
  lastSentAt: number | null,
  now: number
): { at: string; waitMs: number } | null => {
  const newest = newestAgentAt(activity);
  if (newest === null || (mark !== null && newest <= mark)) return null;
  const waitMs =
    lastSentAt === null ? 0 : Math.max(0, lastSentAt + SEEN_THROTTLE_MS - now);
  return { at: new Date(newest).toISOString(), waitMs };
};

/** The localStorage key of the Overview's mark: when this device last left the Overview */
export const OVERVIEW_SEEN_KEY = 'desk-seen-overview';

/** The Overview mark in ms; null when none is kept, it does not parse, or storage cannot be read. Read when the Overview shows */
export const readOverviewSeen = (): number | null => {
  try {
    return timeOf(globalThis.localStorage?.getItem(OVERVIEW_SEEN_KEY));
  } catch {
    return null;
  }
};

/** Keeps the mark at `at`; a storage that refuses the write leaves it as it was. Written when the Overview is left, so the digest does not empty while it is looked at */
export const writeOverviewSeen = (at: number): void => {
  try {
    globalThis.localStorage?.setItem(
      OVERVIEW_SEEN_KEY,
      new Date(at).toISOString()
    );
  } catch {
    return;
  }
};
