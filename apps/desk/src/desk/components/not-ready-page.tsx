import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { cn } from '@codeware/shared/util/ui';
import { ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { type ChatThreadRow, localDay } from '../../supabase';
import type { AskItem } from '../chat-pins';
import type { PrCommandState } from '../commands';
import {
  type NotReadyCard,
  type NotReadyOrder,
  deckOf,
  whyMissing
} from '../view/deck';
import type { Press } from '../view/needs-buttons';

import { DeckCard } from './deck-card';
import { Nothing } from './states';

// The phone's Not ready page: the tickets nobody has labelled for the agent, one card at a time. Ready
// labels it, Later puts it off, Sharpen and Ask open the chat on it, and Dismiss sets it on the pile; a
// legend under the moves says which change the ticket. Previous, Next and a sideways swipe only browse
// the deck and call no action.

/** The longest reason the pile takes, as the function checks it */
const REASON_MAX = 200;

export type NotReadyActions = {
  /** Each resolves true when the function took the command */
  ready: (ticket: string) => Promise<boolean>;
  later: (
    ticket: string,
    until: string | null,
    updatedAt: string
  ) => Promise<boolean>;
  clearLater: (ticket: string) => Promise<boolean>;
  pile: (ticket: string, reason: string) => Promise<boolean>;
  /** Opens a new chat thread about the item, with the text (by default naming the item) waiting in the message box */
  ask: (item: AskItem, text?: string) => void;
};

const quiet = 'h-11 w-full';

const addDays = (now: Date, days: number): string => {
  const day = new Date(now);
  day.setDate(day.getDate() + days);
  return localDay(day);
};

/** The one line a reason holds: line breaks become spaces */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const Later = ({
  now,
  busy,
  onPick
}: {
  now: Date;
  busy: boolean;
  onPick: (until: string | null) => void;
}) => {
  const [day, setDay] = useState('');
  return (
    <div
      className="grid gap-2 rounded-md border p-3"
      data-testid="later-choice"
      data-no-swipe
    >
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onPick(addDays(now, 7))}
        >
          +1 week
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onPick(addDays(now, 30))}
        >
          +1 month
        </Button>
      </div>
      <div className="flex gap-2">
        <Input
          type="date"
          aria-label="Pick a date"
          value={day}
          min={addDays(now, 1)}
          onChange={(e) => setDay(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          disabled={busy || day === ''}
          onClick={() => onPick(day)}
        >
          Set
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => onPick(null)}
      >
        Until it changes
      </Button>
    </div>
  );
};

const Dismiss = ({
  card,
  busy,
  onPile
}: {
  card: NotReadyCard;
  busy: boolean;
  onPile: (reason: string) => void;
}) => {
  const [reason, setReason] = useState(card.reason);
  const text = oneLine(reason);
  return (
    <div
      className="grid gap-2 rounded-md border p-3"
      data-testid="dismiss-form"
      data-no-swipe
    >
      <Input
        aria-label="Reason"
        placeholder="Why it is dismissed"
        maxLength={REASON_MAX}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">
        The reason becomes a comment on the ticket. Do not put secrets in it.
      </p>
      <Button
        type="button"
        variant="destructive"
        disabled={busy || text === ''}
        onClick={() => onPile(text)}
      >
        Add to the pile
      </Button>
    </div>
  );
};

/** What each move does, always shown under the moves; `browse` adds the line on the phone's Previous, Next and swipe */
const Legend = ({ browse }: { browse: boolean }) => (
  <div
    className="grid gap-1 rounded-md bg-muted p-3 text-xs"
    data-testid="deck-legend"
  >
    <p className="font-semibold">Changes the ticket</p>
    <p>
      <span className="font-semibold">Ready</span> labels it for the agent to
      plan.
    </p>
    <p>
      <span className="font-semibold">Later</span> hides it until a date, or
      until it changes.
    </p>
    <p>
      <span className="font-semibold">Dismiss</span> puts it on the pile with a
      reason; the pile page closes it.
    </p>
    <p className="mt-1 font-semibold">Only opens the chat</p>
    <p>
      <span className="font-semibold">Sharpen</span> asks for a rewrite of the
      description; <span className="font-semibold">Ask</span> starts a question
      about it.
    </p>
    {browse ? (
      <p className="mt-1 text-muted-foreground">
        Previous, Next and a swipe only change the card on show.
      </p>
    ) : null}
  </div>
);

/** The drag, in pixels, that counts as a swipe */
const SWIPE_MIN = 60;

/** Where a drag may not start: the controls of the card and the panels marked `data-no-swipe` */
const NO_SWIPE = 'button,input,textarea,select,a,[data-no-swipe]';

/** The moves that send a command for a ticket */
const MOVE_KINDS = ['ready', 'later', 'pile'] as const;

/** Whether a move on the ticket is in flight */
const isSending = (sending: ReadonlySet<string>, ticket: string): boolean =>
  MOVE_KINDS.some((kind) => sending.has(`${kind} ${ticket}`));

/** The moves of a card; its own state, so a new card starts closed. The phone's deck and the desktop's Queue › Not ready pane share them */
export const DeckMoves = ({
  card,
  now,
  can,
  sending,
  readyState,
  notes,
  actions,
  onMoved,
  browse = true
}: {
  card: NotReadyCard;
  now: Date;
  can: boolean;
  sending: ReadonlySet<string>;
  readyState: PrCommandState | undefined;
  notes: ReadonlyMap<string, string>;
  actions: NotReadyActions;
  onMoved: (ticket: string) => void;
  /** The deck browses with Previous, Next and a swipe, which the legend then names */
  browse?: boolean;
}) => {
  const [open, setOpen] = useState<'later' | 'dismiss' | null>(null);
  const { ticket } = card;
  const item: AskItem = {
    id: ticket,
    title: card.title,
    kind: 'Not ready',
    why: card.whyFirst || null
  };
  const busy = !can || isSending(sending, ticket);
  const note =
    notes.get(`ready ${ticket}`) ??
    notes.get(`later ${ticket}`) ??
    notes.get(`pile ${ticket}`) ??
    (readyState?.state === 'refused' ? readyState.note : null);
  const ready = (
    <Button
      key="ready"
      type="button"
      variant={card.primary === 'ready' ? 'default' : 'outline'}
      className="h-11 w-full"
      disabled={busy}
      onClick={() =>
        void actions.ready(ticket).then((ok) => ok && onMoved(ticket))
      }
    >
      Ready
    </Button>
  );
  const dismiss = (
    <Button
      key="dismiss"
      type="button"
      variant={card.primary === 'dismiss' ? 'destructive' : 'ghost'}
      className={cn(
        quiet,
        card.primary === 'dismiss' ? '' : 'text-bad-text hover:text-bad-text'
      )}
      disabled={busy}
      aria-expanded={open === 'dismiss'}
      onClick={() => setOpen(open === 'dismiss' ? null : 'dismiss')}
    >
      Dismiss
    </Button>
  );
  return (
    <>
      {card.primary === 'dismiss' ? dismiss : ready}
      {card.primary === 'dismiss' ? ready : null}
      <div className="grid grid-cols-3 gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          aria-expanded={open === 'later'}
          onClick={() => setOpen(open === 'later' ? null : 'later')}
        >
          Later
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            actions.ask(
              item,
              `Read ${ticket} "${card.title}" and propose a rewrite of the description`
            )
          }
        >
          Sharpen
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => actions.ask(item)}
        >
          Ask
        </Button>
      </div>
      {open === 'later' ? (
        <Later
          now={now}
          busy={busy}
          onPick={(until) =>
            void actions
              .later(ticket, until, card.updatedAt ?? now.toISOString())
              .then((ok) => ok && onMoved(ticket))
          }
        />
      ) : null}
      <hr className="my-1 border-t" />
      {card.primary === 'dismiss' ? null : dismiss}
      {open === 'dismiss' ? (
        <Dismiss
          card={card}
          busy={busy}
          onPile={(reason) =>
            void actions
              .pile(ticket, reason)
              .then((ok) => ok && onMoved(ticket))
          }
        />
      ) : null}
      {readyState?.state === 'pending' ? (
        <p className="text-xs text-muted-foreground" role="status">
          Ready is waiting for the scheduler.
        </p>
      ) : null}
      {note === null ? null : (
        <p role="alert" className="text-xs text-bad-text" data-note>
          {note}
        </p>
      )}
      <Legend browse={browse} />
    </>
  );
};

/** The tickets put off, folded, each with Clear to bring it back */
export const LaterFold = ({
  later,
  can,
  sending,
  onClear
}: {
  later: NotReadyOrder['later'];
  can: boolean;
  sending: ReadonlySet<string>;
  onClear: (ticket: string) => void;
}) =>
  later.length === 0 ? null : (
    <details className="rounded-md border px-3 py-2" data-testid="later-list">
      <summary className="cursor-pointer text-sm font-semibold">
        Later{' '}
        <span className="font-mono text-xs text-muted-foreground">
          {later.length}
        </span>
      </summary>
      <ul className="mt-2 grid gap-2">
        {later.map((l) => (
          <li
            key={l.ticket}
            className="flex min-w-0 items-center gap-2"
            data-later={l.ticket}
          >
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-sm">
                <span className="font-mono text-xs">{l.ticket}</span> {l.title}
              </span>
              <span className="text-xs text-muted-foreground">{l.label}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!can || sending.has(`later ${l.ticket}`)}
              onClick={() => onClear(l.ticket)}
            >
              Clear
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );

/** The Not ready page: one card at a time, and the put-off tickets folded below */
export const NotReadyPage = ({
  deck,
  loaded,
  deckLoaded,
  ticket,
  onShow,
  can,
  now,
  readyStates,
  sending,
  notes,
  actions,
  threads,
  onPress
}: {
  deck: NotReadyOrder;
  /** The queue has been read */
  loaded: boolean;
  /** The deck's own rows (put off, pile) have been read; a ticket is not called off the deck before */
  deckLoaded: boolean;
  /** The cursor: the card a link or the last visit named, null for none */
  ticket: string | null;
  /** Puts a card on show, or none for an empty deck; writes the cursor and the hash */
  onShow: (ticket: string | null) => void;
  /** The control token is set, so a move can be sent */
  can: boolean;
  now: Date;
  /** Each ticket's newest Ready command */
  readyStates: ReadonlyMap<string, PrCommandState>;
  sending: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  actions: NotReadyActions;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
}) => {
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  const drag = useRef<{ x: number; y: number } | null>(null);
  // The 0-based place on show, kept for when the cursor card leaves the deck
  const lastAt = useRef(0);
  // The card last put on show: a cursor that names it and left the deck was dropped by a refresh, not asked for
  const lastShown = useRef<string | null>(null);
  const onDeck =
    ticket !== null &&
    deck.cards.some((c) => c.ticket === ticket && !moved.has(c.ticket));
  const asked = ticket !== null && !onDeck && ticket !== lastShown.current;
  // The deck opens on its first card for a ticket that is not on it, and says why once both the queue
  // view (the cards) and the deck's own rows (put off, pile) are read; until then nothing is concluded
  const read = loaded && deckLoaded;
  const waiting = asked && !read;
  const missing = asked && read && deck.cards.some((c) => !moved.has(c.ticket));
  const shown = deckOf(
    deck.cards,
    moved,
    asked ? null : ticket,
    lastAt.current
  );
  const card = shown.current;
  useEffect(() => {
    lastAt.current = Math.max(0, shown.position - 1);
  }, [shown.position]);
  // The card on show becomes the cursor and goes into the hash; the line keeps the asked ticket there until a move
  const shownTicket = card?.ticket ?? null;
  const settled = loaded && !waiting && !missing;
  useEffect(() => {
    if (!settled) return;
    lastShown.current = shownTicket;
    if (shownTicket !== ticket) onShow(shownTicket);
  }, [settled, shownTicket, ticket, onShow]);
  // A move in flight keeps its card on show, so a refused move's note stays where it was sent
  const locked = card !== null && isSending(sending, card.ticket);
  // Browsing only moves the cursor; no action is called
  const step = (to: string | null) => {
    if (locked || to === null) return;
    onShow(to);
  };
  const onMoved = (done: string) => {
    const after = new Set(moved).add(done);
    setMoved(after);
    onShow(
      deckOf(deck.cards, after, done, lastAt.current).current?.ticket ?? null
    );
  };
  const swipe = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      const from = e.target instanceof Element && e.target.closest(NO_SWIPE);
      drag.current =
        locked || e.pointerType === 'mouse' || from
          ? null
          : { x: e.clientX, y: e.clientY };
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const start = drag.current;
      drag.current = null;
      if (start === null) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy))
        step(dx < 0 ? shown.next : shown.prev);
    },
    onPointerCancel: () => {
      drag.current = null;
    },
    onPointerLeave: () => {
      drag.current = null;
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="not-ready-page">
      {missing && ticket !== null ? (
        <p
          className="text-xs text-muted-foreground"
          role="status"
          data-testid="not-on-deck"
        >
          {ticket} is not on the deck: {whyMissing(deck, ticket)}
        </p>
      ) : null}
      {!loaded || waiting ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading…
        </p>
      ) : card === null ? (
        <Nothing
          title="No ticket waits for a decision"
          icon={<CircleCheck />}
        />
      ) : (
        <>
          <div className="grid grid-cols-3 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 justify-self-start"
              disabled={locked || !shown.hasPrev}
              onClick={() => step(shown.prev)}
            >
              <ChevronLeft />
              Previous
            </Button>
            <p
              className="text-center font-mono text-xs text-muted-foreground"
              data-testid="deck-position"
            >
              {shown.position} of {shown.count}
            </p>
            <Button
              type="button"
              variant="outline"
              className="h-11 justify-self-end"
              disabled={locked || !shown.hasNext}
              onClick={() => step(shown.next)}
            >
              Next
              <ChevronRight />
            </Button>
          </div>
          <div className="min-w-0 touch-pan-y touch-pinch-zoom" {...swipe}>
            <DeckCard
              key={card.ticket}
              card={card}
              now={now}
              threads={threads}
              onPress={onPress}
              moves={
                <DeckMoves
                  card={card}
                  now={now}
                  can={can}
                  sending={sending}
                  readyState={readyStates.get(card.ticket)}
                  notes={notes}
                  actions={actions}
                  onMoved={onMoved}
                />
              }
            />
          </div>
        </>
      )}
      <LaterFold
        later={deck.later}
        can={can}
        sending={sending}
        onClear={(t) => void actions.clearLater(t)}
      />
    </div>
  );
};
