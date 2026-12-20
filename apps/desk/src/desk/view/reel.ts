import type { Issue } from '../../linear';
import { type SuggestionCardRow, localDay } from '../../supabase';
import { type Model, agentState, ideaVerdict } from '../model';
import type { DeskState } from '../state';

import type { Press } from './needs-buttons';

// The Suggestions tab's reel: one card per agent-idea ticket, joined with its `suggestion_cards`
// row when `cdwr agent shots` wrote one. The ticket says where the card stands. Pure.

/** The words a No carries, as the suggest-improvement skill reads them back */
export const DISCARD_WORDS = [
  'not worth it',
  'wrong direction',
  'later',
  'already decided'
] as const;

export type DiscardWord = (typeof DISCARD_WORDS)[number];

/** Where a card stands: still to decide, accepted with the agent state it reached, or discarded with its word */
export type ReelState =
  | { kind: 'deciding' }
  | { kind: 'yes'; label: string }
  | { kind: 'no'; word: string | null };

export type ReelCard = {
  ticket: string;
  title: string;
  /** The ticket's Linear page */
  url: string;
  /** `ui` has before and after images, `code` a diff, `text` no row at all */
  kind: 'ui' | 'code' | 'text';
  /** The area the card is about; null on a text card */
  area: string | null;
  wild: boolean;
  /** Why it is worth doing, two lines at most; null on a text card */
  why: string | null;
  /** The image URLs; null where the render failed or the card has none */
  before: string | null;
  after: string | null;
  diff: string | null;
  /** The reel's day, `YYYY-MM-DD`; a text card's is the day its ticket was filed */
  day: string;
  state: ReelState;
};

export type Reel = {
  /** Today's cards, those to decide first */
  today: ReelCard[];
  /** Older cards, newest day first, those to decide first within a day */
  earlier: ReelCard[];
};

/** A card image's public URL: the bucket's URL and the path, each segment encoded; null without a path */
export const shotUrl = (bucket: string, path: string | null): string | null =>
  path
    ? `${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`
    : null;

/** The discard word in a cancelled idea's last comment; null when the comment holds none of them */
const discardWord = (reason: string | undefined): DiscardWord | null => {
  const text = reason?.toLowerCase() ?? '';
  return DISCARD_WORDS.find((w) => text.includes(w)) ?? null;
};

const stateOf = (state: DeskState, i: Issue): ReelState => {
  switch (ideaVerdict(i)) {
    case 'discarded':
      return { kind: 'no', word: discardWord(state.ideaReasons.get(i.id)) };
    case 'accepted':
      return { kind: 'yes', label: agentState(i) ?? i.status.toLowerCase() };
    case 'to decide':
      return { kind: 'deciding' };
  }
};

const cardOf = (
  i: Issue,
  row: SuggestionCardRow | undefined,
  bucket: string,
  reelState: ReelState
): ReelCard => {
  const base = {
    ticket: i.id,
    // The ticket's title, not the card's: Håkan may have edited it
    title: i.title,
    url: i.url,
    state: reelState
  };
  if (!row)
    return {
      ...base,
      kind: 'text',
      area: null,
      wild: false,
      why: null,
      before: null,
      after: null,
      diff: null,
      day: localDay(new Date(i.createdAt))
    };
  return {
    ...base,
    kind: row.kind === 'code' ? 'code' : 'ui',
    area: row.area,
    wild: row.wild,
    why: row.why,
    before: shotUrl(bucket, row.before_path),
    after: shotUrl(bucket, row.after_path),
    diff: row.diff,
    day: row.reel_on
  };
};

/**
 * The reel: every idea with a card, and every idea still to decide even without one, as a text
 * card. A card whose ticket the desk does not hold (older than the ideas window, or another
 * repo's) has no state to show, so it stays out.
 */
export const reelOf = (m: Model, state: DeskState, now: Date): Reel => {
  const payload = state.data.suggestionCards;
  const rows = new Map((payload?.rows ?? []).map((r) => [r.ticket, r]));
  const bucket = payload?.bucket ?? '';
  const ideas = [...m.ideasPending, ...m.ideasAccepted, ...m.ideasDiscarded];
  const cards = ideas
    .map((i) => ({ i, reelState: stateOf(state, i) }))
    .filter(
      ({ i, reelState }) => rows.has(i.id) || reelState.kind === 'deciding'
    )
    .map(({ i, reelState }) => cardOf(i, rows.get(i.id), bucket, reelState));
  const deciding = (c: ReelCard): number =>
    c.state.kind === 'deciding' ? 0 : 1;
  const today = localDay(now);
  // A stable sort keeps the ideas' own order within a day and a state
  const sorted = cards.sort(
    (a, b) => b.day.localeCompare(a.day) || deciding(a) - deciding(b)
  );
  return {
    today: sorted.filter((c) => c.day >= today),
    earlier: sorted.filter((c) => c.day < today)
  };
};

/** The reel in the order j and k move through it */
export const reelOrder = (reel: Reel): ReelCard[] => [
  ...reel.today,
  ...reel.earlier
];

/** The card on the stage: the one the hash names, else the first to decide, else the first */
export const stageCard = (
  reel: Reel,
  ticket: string | null
): ReelCard | null => {
  const all = reelOrder(reel);
  return (
    all.find((c) => c.ticket === ticket) ??
    all.find((c) => c.state.kind === 'deciding') ??
    all[0] ??
    null
  );
};

/** The card next to `ticket` in the reel, `step` away; null at either end */
export const reelStep = (
  reel: Reel,
  ticket: string | null,
  step: 1 | -1
): ReelCard | null => {
  const all = reelOrder(reel);
  const at = all.findIndex((c) => c.ticket === ticket);
  return all[at + step] ?? null;
};

/** What a card's buttons press: every one in one place, so desk commands can take Linear's place */
export type ReelPresses = {
  yes: Press;
  no: (word: DiscardWord | null) => Press;
  comment: Press;
};

/** Until the desk can decide a card itself, each button opens the ticket in Linear */
export const reelPresses = (card: ReelCard): ReelPresses => {
  const open: Press = { kind: 'url', url: card.url };
  return { yes: open, no: () => open, comment: open };
};
