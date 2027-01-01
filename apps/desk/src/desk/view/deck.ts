import type { DeckLaterRow, DismissPileRow } from '../../supabase';
import { type Model, type SentryRow, issueIndex } from '../model';
import type { DeskData, RefineFilter } from '../state';
import type { CardDetails, NotReadyRow } from '../types';

import { type PhoneProgressPr, prOf } from './phone';
import { type RefineRow, refinementView } from './refinement';

// The phone's decks: one card at a time, the current one, where it is, and the Not ready deck's order. Pure.

/** A deck on show: the card in front, its place among the cards not moved, and whether it can step */
export type Deck<T> = {
  current: T | null;
  /** 1-based among the cards not moved; 0 for an empty deck */
  position: number;
  /** The cards not moved this visit */
  count: number;
  /** The ticket one step back, or null at the first card */
  prev: string | null;
  /** The ticket one step on, or null at the last card */
  next: string | null;
  hasPrev: boolean;
  hasNext: boolean;
};

/**
 * The cards not yet moved this visit, with the cursor's card on show. Without a cursor the first is on
 * show. A cursor that was moved gives its place to the next card not moved, or the previous one when it
 * was the last; a cursor the cards no longer hold keeps the place it had, `lastAt` (0-based), clamped to
 * the last card.
 */
export const deckOf = <T extends { ticket: string }>(
  cards: readonly T[],
  moved: ReadonlySet<string>,
  cursor: string | null = null,
  lastAt = 0
): Deck<T> => {
  const rest = cards.filter((c) => !moved.has(c.ticket));
  let at = cursor === null ? 0 : rest.findIndex((c) => c.ticket === cursor);
  if (at < 0) {
    const i = cards.findIndex((c) => c.ticket === cursor);
    if (i >= 0) {
      const open = (c: T) => !moved.has(c.ticket);
      const pick =
        cards.slice(i + 1).find(open) ?? cards.slice(0, i).reverse().find(open);
      if (pick) at = rest.indexOf(pick);
    }
  }
  if (at < 0) at = Math.max(0, Math.min(lastAt, rest.length - 1));
  const current = rest[at] ?? null;
  const prev = current === null ? null : (rest[at - 1]?.ticket ?? null);
  const next = current === null ? null : (rest[at + 1]?.ticket ?? null);
  return {
    current,
    position: current === null ? 0 : at + 1,
    count: rest.length,
    prev,
    next,
    hasPrev: prev !== null,
    hasNext: next !== null
  };
};

/** Days a ticket stays untouched before the deck puts it ahead of the rest */
export const STALE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The buckets of the Not ready deck, first to show first */
export type Bucket = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type NotReadyCard = {
  ticket: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** The last title or description change; null when unknown or on an older view */
  changedAt: string | null;
  parent: NotReadyRow['parent'];
  blockers: string[];
  asks: string | null;
  /** What the Details fold shows; null on an older view */
  details: CardDetails | null;
  /** The ticket's PR as the watch reads it; null without one */
  pr: PhoneProgressPr | null;
  bucket: Bucket;
  /** The line at the top of the card: why it comes first */
  whyFirst: string;
  /** The daily review's one line on the ticket; null without one */
  reviewLine: string | null;
  sentry: boolean;
  /** The Sentry verdict of a Sentry card; `unread` counts as a bug */
  verdict: SentryRow['verdict'];
  /** The main move: Dismiss for a Sentry noise or transient card, else Ready */
  primary: 'ready' | 'dismiss';
  /** The reason Dismiss starts with; empty for a card with no verdict to quote */
  reason: string;
};

/** A ticket put off, with when it comes back */
export type LaterCard = {
  ticket: string;
  title: string;
  /** `YYYY-MM-DD`, or null for until it changes */
  until: string | null;
  label: string;
};

export type NotReadyOrder = {
  cards: NotReadyCard[];
  later: LaterCard[];
  /** The tickets on the dismiss pile, which the cards leave out */
  piled: ReadonlySet<string>;
};

/** Why a ticket is not among the cards: put off, on the pile, or just not waiting for a label */
export const whyMissing = (
  { later, piled }: Pick<NotReadyOrder, 'later' | 'piled'>,
  ticket: string
): string => {
  const put = later.find((l) => l.ticket === ticket);
  if (put) return `put off ${put.label}`;
  return piled.has(ticket) ? 'on the pile' : 'not waiting for a label';
};

/** The part of a refinement row the order reads */
type RefineLike = Pick<RefineRow, 'ticket'> & {
  validity: Pick<RefineRow['validity'], 'value'>;
  proposals: readonly Pick<RefineRow['proposals'][number], 'kind' | 'state'>[];
};

export type OrderInput = {
  /** The daily review; only its stale tickets are read */
  review: { stale: readonly { ticket: string; why: string }[] } | null;
  refinements: readonly RefineLike[];
  sentry: readonly Pick<SentryRow, 'id' | 'verdict'>[];
  later: readonly DeckLaterRow[];
  pile: readonly Pick<DismissPileRow, 'ticket'>[];
  now: Date;
  /** The PRs the watch holds for these tickets, for the Details fold; a ticket without one has no PR block */
  prs?: ReadonlyMap<string, PhoneProgressPr>;
};

/** What an open refinement finding of these kinds says */
const REFINE_WORD: Record<string, string> = {
  duplicate: 'a duplicate',
  superseded: 'superseded',
  'no-done': 'no definition of done'
};

const refineWord = (r: RefineLike | undefined): string | null => {
  if (!r) return null;
  if (r.validity.value === 'obsolete') return 'obsolete';
  const open = r.proposals.find(
    (p) => p.state === 'open' && REFINE_WORD[p.kind] !== undefined
  );
  return open ? (REFINE_WORD[open.kind] ?? null) : null;
};

const ticketNumber = (ticket: string): number => Number(ticket.slice(4));

const time = (iso: string | null): number | null => {
  if (iso === null) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** Oldest created first; one without a date last, then by number */
const byCreated = (a: NotReadyCard, b: NotReadyCard): number => {
  const x = time(a.createdAt);
  const y = time(b.createdAt);
  if (x !== y) return x === null ? 1 : y === null ? -1 : x - y;
  return ticketNumber(a.ticket) - ticketNumber(b.ticket);
};

/** Newest change first, then by number */
const byChanged = (a: NotReadyCard, b: NotReadyCard): number =>
  (time(b.changedAt) ?? 0) - (time(a.changedAt) ?? 0) ||
  ticketNumber(a.ticket) - ticketNumber(b.ticket);

const dayLabel = (until: string): string => {
  const d = new Date(`${until}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? until
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** Whether a later row still hides its ticket: a day in the future, or no change since the desk saw it */
const snoozed = (
  row: DeckLaterRow,
  updatedAt: string | null,
  now: Date
): boolean => {
  if (row.until !== null) {
    const day = new Date(`${row.until}T00:00:00`).getTime();
    return !Number.isNaN(day) && day > now.getTime();
  }
  const seen = time(row.seen_updated_at);
  const at = time(updatedAt);
  // A ticket read without updatedAt can never be seen to change, so it is not held
  return seen !== null && at !== null && at <= seen;
};

/**
 * The cards of the Not ready deck in the order they come: an open question, one filed in the last
 * 24 hours, one whose title or description changed in the last 24 hours (newest change first), an
 * unblocked ticket, one the daily review or a refinement finding flags, one untouched for STALE_DAYS,
 * then the rest, oldest created first within each. Tickets in the pile are left out; tickets put off
 * are returned apart, so nothing open is hidden.
 */
export const notReadyOrder = (
  rows: readonly NotReadyRow[],
  { review, refinements, sentry, later, pile, now, prs }: OrderInput
): NotReadyOrder => {
  const piled = new Set(pile.map((p) => p.ticket));
  const laterOf = new Map(later.map((l) => [l.ticket, l]));
  const stale = new Map((review?.stale ?? []).map((s) => [s.ticket, s.why]));
  const refined = new Map(refinements.map((r) => [r.ticket, r]));
  const verdicts = new Map(sentry.map((s) => [s.id, s.verdict]));
  const cards: NotReadyCard[] = [];
  const hidden: LaterCard[] = [];
  for (const row of rows) {
    if (piled.has(row.ticket)) continue;
    const title = row.title ?? row.ticket;
    const put = laterOf.get(row.ticket);
    if (put && snoozed(put, row.updatedAt, now)) {
      hidden.push({
        ticket: row.ticket,
        title,
        until: put.until,
        label:
          put.until === null
            ? 'until it changes'
            : `until ${dayLabel(put.until)}`
      });
      continue;
    }
    const reviewLine = stale.get(row.ticket) ?? null;
    const word = refineWord(refined.get(row.ticket));
    const updated = time(row.updatedAt);
    const days =
      updated === null ? 0 : Math.floor((now.getTime() - updated) / DAY_MS);
    const created = time(row.createdAt);
    const fresh = created !== null && now.getTime() - created < DAY_MS;
    const changed = time(row.changedAt ?? null);
    const rewritten =
      changed !== null &&
      now.getTime() - changed < DAY_MS &&
      now.getTime() - changed > -DAY_MS;
    const [bucket, whyFirst]: [Bucket, string] =
      row.why === 'question'
        ? [1, 'Open question']
        : fresh
          ? [2, 'Filed in the last day']
          : rewritten
            ? [3, 'Changed in the last day']
            : row.why === 'unblocked'
              ? [4, 'Unblocked']
              : reviewLine !== null
                ? [5, `Review: ${reviewLine}`]
                : word !== null
                  ? [5, `Refinement: ${word}`]
                  : days >= STALE_DAYS
                    ? [6, `Untouched ${days} days`]
                    : [7, 'Oldest'];
    const verdict = row.sentry ? (verdicts.get(row.ticket) ?? null) : null;
    const quiet = verdict === 'noise' || verdict === 'transient';
    cards.push({
      ticket: row.ticket,
      title,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      changedAt: row.changedAt ?? null,
      parent: row.parent,
      blockers: row.blockers,
      asks: row.asks,
      details: row.details,
      pr: prs?.get(row.ticket) ?? null,
      bucket,
      whyFirst,
      reviewLine,
      sentry: row.sentry,
      verdict,
      primary: quiet ? 'dismiss' : 'ready',
      reason: quiet ? `Sentry verdict: ${verdict}` : ''
    });
  }
  cards.sort(
    (a, b) =>
      a.bucket - b.bucket ||
      (a.bucket === 3 ? byChanged(a, b) : byCreated(a, b))
  );
  hidden.sort((a, b) => ticketNumber(a.ticket) - ticketNumber(b.ticket));
  return { cards, later: hidden, piled };
};

/** The reason most pile items share, case and edge spaces aside, and how many do; null when none repeats */
export const pileNote = (
  pile: readonly Pick<DismissPileRow, 'reason'>[]
): { reason: string; count: number } | null => {
  const counts = new Map<string, { reason: string; count: number }>();
  for (const { reason } of pile) {
    const text = reason.trim();
    const key = text.toLowerCase();
    const seen = counts.get(key);
    if (seen) seen.count += 1;
    else counts.set(key, { reason: text, count: 1 });
  }
  let best: { reason: string; count: number } | null = null;
  for (const entry of counts.values())
    if (entry.count > 1 && (best === null || entry.count > best.count))
      best = entry;
  return best;
};

/** The most a Dismiss batch takes */
export const BATCH_MAX = 25;

type RefinedData = Pick<
  DeskData,
  'refinement' | 'dismissals' | 'buckets' | 'closed' | 'done' | 'storedAt'
>;

let lastRefined: (RefinedData & { rows: readonly RefineRow[] }) | null = null;

/** The refinement's open rows; the index is parsed once for as long as the data and the ticket lists are the same (the buckets map changes in place, so its refresh time stands for it) */
const refinedRows = (
  data: RefinedData,
  filter: RefineFilter,
  now: Date
): readonly RefineRow[] => {
  if (
    lastRefined?.refinement === data.refinement &&
    lastRefined.dismissals === data.dismissals &&
    lastRefined.buckets === data.buckets &&
    lastRefined.storedAt === data.storedAt &&
    lastRefined.closed === data.closed &&
    lastRefined.done === data.done
  )
    return lastRefined.rows;
  const rows =
    refinementView(
      data.refinement,
      data.dismissals,
      filter,
      now,
      issueIndex(data)
    )?.all ?? [];
  lastRefined = {
    refinement: data.refinement,
    dismissals: data.dismissals,
    buckets: data.buckets,
    storedAt: data.storedAt,
    closed: data.closed,
    done: data.done,
    rows
  };
  return rows;
};

/** The Not ready deck as the desk's data gives it */
export const deckFromData = (
  m: Pick<Model, 'notReady' | 'watch' | 'sentry'>,
  data: Pick<DeskData, 'reviews' | 'deck'> & RefinedData,
  filter: RefineFilter,
  now: Date
): NotReadyOrder =>
  notReadyOrder(m.notReady, {
    prs: new Map(
      m.notReady.flatMap((r) => {
        const pr = prOf(m.watch.get(r.ticket)?.entry);
        return pr === null ? [] : [[r.ticket, pr] as const];
      })
    ),
    review: data.reviews,
    refinements: m.notReady.length ? refinedRows(data, filter, now) : [],
    sentry: m.sentry,
    later: data.deck?.later ?? [],
    pile: data.deck?.pile ?? [],
    now
  });
