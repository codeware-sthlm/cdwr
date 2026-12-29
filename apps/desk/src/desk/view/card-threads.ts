import type { ChatThreadRow } from '../../supabase';
import { isClosed } from '../chat';

import type { Press } from './needs-buttons';

// A card's chat threads: found by the id the card names (a ticket, or a Sentry short id), which Ask
// names first. Pure.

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

/** A card's chat threads, as its chat icon shows them */
export type CardThreads = {
  /** Every thread naming the card first */
  count: number;
  /** The newest open thread; undefined when every thread is closed, or there is none */
  open: ChatThreadRow | undefined;
  /**
   * What the icon opens: the newest open thread, else the newest closed one, which the chat opens
   * read-only; null when there is no thread, and the card shows no icon
   */
  press: Press | null;
};

/** The chat threads of the card that names `id` */
export const cardThreads = (
  threads: readonly ChatThreadRow[],
  id: string
): CardThreads => {
  const mine = threadsOf(threads, id);
  const open = mine.find((t) => !isClosed(t));
  const target = open ?? mine[0];
  return {
    count: mine.length,
    open,
    press: target ? { kind: 'chat-thread', thread: target.id } : null
  };
};

/**
 * A card's Ask: the newest open thread opens when there is one, else `ask` starts a new one. A
 * closed thread is read-only, so it is never resumed.
 */
export const askOrResume = (
  threads: readonly ChatThreadRow[],
  id: string,
  ask: Press
): Press => {
  const { open } = cardThreads(threads, id);
  return open ? { kind: 'chat-thread', thread: open.id } : ask;
};
