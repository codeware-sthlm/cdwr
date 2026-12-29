import type { ChatThreadRow } from '../../supabase';
import type { SentryRow } from '../model';

import { askOrResume, cardThreads, namesFirst } from './card-threads';
import type { Press } from './needs-buttons';
import { askText } from './reel';

// A Sentry card's chat threads: found by the card's short id, which Ask names first. Pure.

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
  return {
    count: cardThreads(threads, id).count,
    press: askOrResume(threads, id, {
      kind: 'ask',
      text: askText(id, sentryWhat(r))
    })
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
