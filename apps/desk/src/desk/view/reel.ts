import type { Issue } from '../../linear';
import {
  type ChatThreadRow,
  type SuggestionCardRow,
  localDay
} from '../../supabase';
import { DAY_MS, dayKey, dayLabel } from '../format';
import { type Model, agentState, ideaVerdict } from '../model';
import type { DeskState } from '../state';
import { LANES, type Lane, type SuggestNext } from '../types';

import { threadsOf } from './card-threads';
import type { Press } from './needs-buttons';

// The Cinema page's reel: one card per agent-idea ticket, joined with its `suggestion_cards`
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

/** Where a card's Yes or No command stands: nothing sent, in flight, waiting for the scheduler, or applied (the ticket then moves on its own); `note` is why the last one failed or was refused */
export type ReelCommand = {
  phase: 'idle' | 'sending' | 'pending' | 'applied';
  note: string;
};

/** A chat thread about a card's idea: the one with the newest message whose title names its ticket first */
export type ReelThread = {
  id: string;
  title: string;
  /** Its newest message: `updated_at` moves on every chat event, never on a close, reopen or label */
  at: string;
};

export type ReelCard = {
  ticket: string;
  title: string;
  /** The ticket's Linear page */
  url: string;
  /** `ui` has before and after images, `code` a diff, `text` no row at all */
  kind: 'ui' | 'code' | 'text';
  /** The lane the card belongs to; null on a text card and on a card from before the lanes */
  lane: Lane | null;
  /** The area an old card is about, from before the lanes; null on a text card and on a newer card */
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
  command: ReelCommand;
  /** The chat thread about the idea; null when there is none, or the threads have not loaded */
  thread: ReelThread | null;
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

/**
 * The discard word in a cancelled idea's last comment, the one that comes first, so a desk No's
 * device name after it never wins; null when the comment holds none of them
 */
const discardWord = (reason: string | undefined): DiscardWord | null => {
  const text = reason?.toLowerCase() ?? '';
  const found = DISCARD_WORDS.map((w) => ({ w, at: text.indexOf(w) }))
    .filter((f) => f.at >= 0)
    .sort((a, b) => a.at - b.at);
  return found[0]?.w ?? null;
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

const commandOf = (m: Model, state: DeskState, ticket: string): ReelCommand => {
  const sent = m.ideaCommands.get(ticket);
  const note =
    state.controls.ideaNotes.get(ticket) ??
    (sent?.state === 'refused' ? sent.note : '');
  if (state.controls.ideaSending.has(ticket)) return { phase: 'sending', note };
  if (sent?.state === 'pending') return { phase: 'pending', note };
  if (sent?.state === 'applied') return { phase: 'applied', note };
  return { phase: 'idle', note };
};

/** The first ticket id a thread title names, upper case; null when it names none */
export const firstTicket = (title: string): string | null =>
  /\b[a-z]+-\d+\b/i.exec(title)?.[0].toUpperCase() ?? null;

/**
 * The thread with the newest message whose title names `ticket` first, so COD-12 never matches
 * COD-123, nor a thread about another idea that only mentions it. A thread is titled with its
 * first message's first line, which Ask starts with `Question about COD-n`.
 */
export const threadOf = (
  threads: readonly ChatThreadRow[],
  ticket: string
): ReelThread | null => {
  const t = threadsOf(threads, ticket)[0];
  return t ? { id: t.id, title: t.title, at: t.updated_at } : null;
};

/** The lane a card is in: its row's, else the ticket's `idea:<lane>` label; null for neither */
const laneOf = (i: Issue, row: SuggestionCardRow | undefined): Lane | null =>
  LANES.find((l) => l === row?.lane) ??
  LANES.find((l) => i.labels.includes(`idea:${l}`)) ??
  null;

const cardOf = (
  i: Issue,
  row: SuggestionCardRow | undefined,
  bucket: string,
  reelState: ReelState,
  command: ReelCommand,
  thread: ReelThread | null
): ReelCard => {
  const base = {
    ticket: i.id,
    // The ticket's title, not the card's: Håkan may have edited it
    title: i.title,
    url: i.url,
    state: reelState,
    command,
    thread
  };
  if (!row)
    return {
      ...base,
      kind: 'text',
      lane: laneOf(i, row),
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
    lane: laneOf(i, row),
    area: row.area,
    wild: row.wild,
    why: row.why,
    before: shotUrl(bucket, row.before_path),
    after: shotUrl(bucket, row.after_path),
    diff: row.diff,
    day: row.reel_on
  };
};

/** The ideas the reel shows, each with its state: those with a card, and those still to decide */
const reelIdeas = (
  m: Model,
  state: DeskState
): { i: Issue; reelState: ReelState }[] => {
  const rows = new Set(
    (state.data.suggestionCards?.rows ?? []).map((r) => r.ticket)
  );
  return [...m.ideasPending, ...m.ideasAccepted, ...m.ideasDiscarded]
    .map((i) => ({ i, reelState: stateOf(state, i) }))
    .filter(
      ({ i, reelState }) => rows.has(i.id) || reelState.kind === 'deciding'
    );
};

/** The ids of the ideas the reel shows */
export const reelTickets = (m: Model, state: DeskState): Set<string> =>
  new Set(reelIdeas(m, state).map(({ i }) => i.id));

/**
 * The reel: every idea with a card, and every idea still to decide even without one, as a text
 * card. A card whose ticket the desk does not hold (older than the ideas window, or another
 * repo's) has no state to show, so it stays out.
 */
export const reelOf = (m: Model, state: DeskState, now: Date): Reel => {
  const payload = state.data.suggestionCards;
  const rows = new Map((payload?.rows ?? []).map((r) => [r.ticket, r]));
  const bucket = payload?.bucket ?? '';
  const threads = state.data.chatThreads ?? [];
  const cards = reelIdeas(m, state).map(({ i, reelState }) =>
    cardOf(
      i,
      rows.get(i.id),
      bucket,
      reelState,
      commandOf(m, state, i.id),
      threadOf(threads, i.id)
    )
  );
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

/** The one line that says when the next reel comes, or why none will; null from a host that does not report it */
export const nextReelLine = (
  next: SuggestNext | null,
  now: Date
): string | null => {
  if (!next) return null;
  const clock = `${String(next.hour).padStart(2, '0')}:00`;
  const after = `after ${clock}`;
  // Against the viewer's date, so a stale row or a read across midnight is never called today
  const today = dayKey(now);
  const tomorrow = dayKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  );
  const day =
    next.next === null || next.next <= today
      ? 'today'
      : next.next === tomorrow
        ? 'tomorrow'
        : dayLabel(next.next);
  const room =
    next.cards !== null && next.cards > 0 ? ` · up to ${next.cards} new` : '';
  // Each lane's ideas against its quota, those with no quota left out
  const lanes = next.lanes
    ?.filter((l) => l.quota > 0)
    .map((l) => `${l.lane} ${l.open}/${l.quota} · `)
    .join('');
  const line = (text: string): string => `${lanes ?? ''}${text}`;
  switch (next.state) {
    case 'off':
      return 'Suggestions are off';
    case 'unavailable':
      return 'Next reel unknown: Linear did not answer';
    case 'skipped': {
      // The fill is the morning's read: deciding ideas does not bring a reel before the next try
      const open = next.lanes
        ? 'every lane was full'
        : next.open === null
          ? 'ideas were open'
          : `${next.open} ${next.open === 1 ? 'idea was' : 'ideas were'} open`;
      return line(
        `No new reel today: ${open} at ${clock} · next try ${day} ${after}`
      );
    }
    case 'early':
    case 'due':
      return line(`Next reel ${day} ${after}${room}`);
    case 'done':
      return line(`Next reel ${day} ${after}`);
  }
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

/**
 * The card on the stage while some cards are new to the viewer: the one the hash names, else the
 * first to decide among the cards not in `fresh`, so a card that arrives never takes the stage
 * unprompted and deciding the staged card moves on to the next one. When every card the viewer
 * has seen is decided it keeps the first of them; with none seen it is `stageCard`.
 */
export const stageOf = (
  reel: Reel,
  ticket: string | null,
  fresh: ReadonlySet<string>
): ReelCard | null => {
  const all = reelOrder(reel);
  const seen = all.filter((c) => !fresh.has(c.ticket));
  return (
    all.find((c) => c.ticket === ticket) ??
    seen.find((c) => c.state.kind === 'deciding') ??
    seen[0] ??
    stageCard(reel, null)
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

/** The screenings panel's lane filter: one lane, or null for every card, old ones without a lane included */
export type ScreeningLane = Lane | null;

/** The screenings panel's filter: every card, or those still open, accepted or discarded */
export const SCREENING_FILTERS = ['all', 'open', 'yes', 'no'] as const;

export type ScreeningFilter = (typeof SCREENING_FILTERS)[number];

const FILTER_OF = {
  deciding: 'open',
  yes: 'yes',
  no: 'no'
} as const satisfies Record<ReelState['kind'], ScreeningFilter>;

/** One card in the panel: its title, and its kind and outcome for the muted line under it */
export type ScreeningRow = {
  ticket: string;
  title: string;
  kind: ReelCard['kind'];
  state: ReelState['kind'];
  /** `open`, `yes · COD-1`, `no · later` or `no` */
  outcome: string;
};

/** A day's cards in the panel, newest day first */
export type ScreeningDay = {
  day: string;
  /** `Today · Dec 20`, `Yesterday · Dec 19`, or `Dec 18` */
  label: string;
  /** How many of the day's cards are decided, of all of them whatever the filter */
  decided: number;
  total: number;
  /** The day's cards the filter keeps */
  rows: ScreeningRow[];
};

export type Screenings = {
  /** Every card in the reel */
  total: number;
  counts: Record<ScreeningFilter, number>;
  /** Days with at least one card the filter keeps */
  days: ScreeningDay[];
};

/** `Today · Dec 20` for `today`, `Yesterday · Dec 19` for the day before, else `Dec 18` */
export const screeningDay = (day: string, today: string): string => {
  const date = dayLabel(day);
  if (day === today) return `Today · ${date}`;
  // Noon, so a daylight saving shift cannot move the day
  const before = dayKey(new Date(`${today}T12:00`).getTime() - DAY_MS);
  return day === before ? `Yesterday · ${date}` : date;
};

/** The cards the filmstrip shows: today's, else the newest day that has any, and the rest of the earlier ones */
export const filmstrip = (
  reel: Reel,
  today: string
): { label: string; cards: ReelCard[]; rest: ReelCard[] } => {
  const cards = reel.today.length
    ? reel.today
    : reel.earlier.filter((c) => c.day === reel.earlier[0]?.day);
  return {
    label: cards[0] ? screeningDay(cards[0].day, today) : '',
    cards,
    rest: reel.earlier.filter((c) => !cards.includes(c))
  };
};

const outcomeOf = (card: ReelCard): string => {
  switch (card.state.kind) {
    case 'deciding':
      return 'open';
    case 'yes':
      return `yes · ${card.ticket}`;
    case 'no':
      return card.state.word ? `no · ${card.state.word}` : 'no';
  }
};

/**
 * The screenings panel: the reel's cards grouped by day, newest first, those the filter and the lane
 * keep. A card without a lane shows only when no lane is chosen. `today` is the reel's current
 * day, `YYYY-MM-DD`.
 */
export const screenings = (
  reel: Reel,
  filter: ScreeningFilter,
  today: string,
  lane: ScreeningLane = null
): Screenings => {
  const all = reelOrder(reel).filter((c) => lane === null || c.lane === lane);
  const counts: Record<ScreeningFilter, number> = {
    all: all.length,
    open: 0,
    yes: 0,
    no: 0
  };
  const days: ScreeningDay[] = [];
  for (const c of all) {
    const f = FILTER_OF[c.state.kind];
    counts[f] += 1;
    // The reel is in day order, so a card joins the last group or starts the next
    let group = days.at(-1);
    if (group?.day !== c.day) {
      group = {
        day: c.day,
        label: screeningDay(c.day, today),
        decided: 0,
        total: 0,
        rows: []
      };
      days.push(group);
    }
    group.total += 1;
    if (f !== 'open') group.decided += 1;
    if (filter === 'all' || filter === f)
      group.rows.push({
        ticket: c.ticket,
        title: c.title,
        kind: c.kind,
        state: c.state.kind,
        outcome: outcomeOf(c)
      });
  }
  return {
    total: all.length,
    counts,
    days: days.filter((d) => d.rows.length > 0)
  };
};

/** What a card's buttons press: every one in one place */
export type ReelPresses = {
  yes: Press;
  no: (word: DiscardWord | null) => Press;
  /** A new chat thread about the idea */
  ask: Press;
  /** The idea's thread, when it has one */
  thread: Press | null;
  /** A decided card's Open in Linear */
  linear: Press;
};

/** What an Ask button leaves in the chat box: the ticket and its title, for the question to follow */
export const askText = (ticket: string, title: string): string =>
  `Question about ${ticket} "${title}": `;

/** Whether a card's Yes and No wait: a command is in flight, pending or applied, so a press would only repeat it */
export const reelBusy = (card: ReelCard, canCommand: boolean): boolean =>
  canCommand && card.command.phase !== 'idle';

/**
 * With commands available Yes accepts the idea and No declines it with its word, as desk commands the
 * host's scheduler applies. A No without a word, and Yes and No without commands, open the ticket in
 * Linear. Ask and the thread open the chat, which needs no commands.
 */
export const reelPresses = (
  card: ReelCard,
  canCommand: boolean
): ReelPresses => {
  const open: Press = { kind: 'url', url: card.url };
  const chat = {
    ask: { kind: 'ask', text: askText(card.ticket, card.title) },
    thread: card.thread
      ? { kind: 'chat-thread', thread: card.thread.id }
      : null,
    linear: open
  } as const satisfies Omit<ReelPresses, 'yes' | 'no'>;
  if (!canCommand) return { yes: open, no: () => open, ...chat };
  return {
    yes: { kind: 'idea-accept', ticket: card.ticket },
    no: (word) =>
      word === null
        ? open
        : { kind: 'idea-decline', ticket: card.ticket, word },
    ...chat
  };
};
