import type { ChatThreadRow } from '../../supabase';
import { isClosed } from '../chat';
import type { SentryRow } from '../model';

import type { Press } from './needs-buttons';
import { askText } from './reel';

// A Sentry card's chat threads: found by the card's short id, which Ask names first. Pure.

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a thread title names `id` first: as a whole id, so CMS-2Z never matches CMS-2Z1, and with
 * no ticket named before it, so a thread about COD-60 that mentions CMS-2Z is not CMS-2Z's
 */
export const namesFirst = (title: string, id: string): boolean => {
  const at = new RegExp(`(?<![\\w-])${escaped(id)}(?![\\w-])`, 'i').exec(
    title
  )?.index;
  if (at === undefined) return false;
  const ticket = /\b[a-z]+-\d+\b/i.exec(title);
  return ticket === null || ticket.index >= at;
};

/** Every thread whose title names `id` first, newest message first */
export const threadsOf = (
  threads: readonly ChatThreadRow[],
  id: string
): ChatThreadRow[] =>
  threads
    .filter((t) => namesFirst(t.title, id))
    // The list is not kept in order when a thread changes in place
    .sort((a, b) =>
      a.updated_at === b.updated_at ? 0 : a.updated_at < b.updated_at ? 1 : -1
    );

/** The id a Sentry card's threads go by: its Sentry short id, or its ticket when it has none */
export const sentryAskId = (r: Pick<SentryRow, 'id' | 'shortId'>): string =>
  r.shortId ?? r.id;

/** What fails, as a Sentry card shows it: the ticket title without its short id */
export const sentryWhat = (r: Pick<SentryRow, 'title' | 'shortId'>): string =>
  r.shortId ? r.title.slice(r.shortId.length + 1).trim() : r.title;

/**
 * A Sentry card's thread count and its Ask: the newest open thread opens when there is one, as on a
 * ticket, else Ask starts a new one about the card's short id. A closed thread is read-only, so it
 * counts but is never resumed.
 */
export const sentryAsk = (
  r: Pick<SentryRow, 'id' | 'shortId' | 'title'>,
  threads: readonly ChatThreadRow[]
): { count: number; press: Press } => {
  const id = sentryAskId(r);
  const mine = threadsOf(threads, id);
  const open = mine.find((t) => !isClosed(t));
  return {
    count: mine.length,
    press: open
      ? { kind: 'chat-thread', thread: open.id }
      : { kind: 'ask', text: askText(id, sentryWhat(r)) }
  };
};

/**
 * The Sentry ticket a thread title names first, by short id (or its ticket without one); undefined
 * for none. The rows are read only when the title holds something shaped like an id.
 */
export const sentryOfTitle = <R extends Pick<SentryRow, 'id' | 'shortId'>>(
  title: string,
  rows: () => readonly R[]
): R | undefined =>
  /[a-z0-9]-[a-z0-9]/i.test(title)
    ? rows().find((r) => namesFirst(title, sentryAskId(r)))
    : undefined;
