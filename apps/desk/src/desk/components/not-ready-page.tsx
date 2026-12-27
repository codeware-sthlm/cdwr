import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { cn } from '@codeware/shared/util/ui';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';

import { localDay } from '../../supabase';
import type { PrCommandState } from '../commands';
import { type NotReadyCard, type NotReadyOrder, deckOf } from '../view/deck';

import { DeckCard } from './deck-card';
import { Nothing } from './states';

// The phone's Not ready page: the tickets nobody has labelled for the agent, one card at a time. Ready
// labels it, Later puts it off, Sharpen and Ask open the chat on it, and Dismiss sets it on the pile.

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
  /** Opens a new chat thread with the text waiting in the message box */
  ask: (text: string) => void;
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

/** The moves of a card; its own state, so a new card starts closed */
const Moves = ({
  card,
  now,
  can,
  sending,
  readyState,
  notes,
  actions,
  onMoved
}: {
  card: NotReadyCard;
  now: Date;
  can: boolean;
  sending: ReadonlySet<string>;
  readyState: PrCommandState | undefined;
  notes: ReadonlyMap<string, string>;
  actions: NotReadyActions;
  onMoved: (ticket: string) => void;
}) => {
  const [open, setOpen] = useState<'later' | 'dismiss' | null>(null);
  const { ticket } = card;
  const busy =
    !can ||
    sending.has(`ready ${ticket}`) ||
    sending.has(`later ${ticket}`) ||
    sending.has(`pile ${ticket}`);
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
              `Read ${ticket} "${card.title}" and propose a rewrite of the description`
            )
          }
        >
          Sharpen
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            actions.ask(`Question about ${ticket} "${card.title}": `)
          }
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
    </>
  );
};

/** The Not ready page: one card at a time, and the put-off tickets folded below */
export const NotReadyPage = ({
  deck,
  loaded,
  can,
  now,
  readyStates,
  sending,
  notes,
  actions
}: {
  deck: NotReadyOrder;
  /** The queue has been read */
  loaded: boolean;
  /** The control token is set, so a move can be sent */
  can: boolean;
  now: Date;
  /** Each ticket's newest Ready command */
  readyStates: ReadonlyMap<string, PrCommandState>;
  sending: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  actions: NotReadyActions;
}) => {
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  const shown = deckOf(deck.cards, moved);
  const card = shown.current;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="not-ready-page">
      {!loaded ? (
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
          <p
            className="font-mono text-xs text-muted-foreground"
            data-testid="deck-left"
          >
            {shown.count - shown.position} left
          </p>
          <DeckCard
            key={card.ticket}
            card={card}
            now={now}
            moves={
              <Moves
                card={card}
                now={now}
                can={can}
                sending={sending}
                readyState={readyStates.get(card.ticket)}
                notes={notes}
                actions={actions}
                onMoved={(ticket) => setMoved((s) => new Set(s).add(ticket))}
              />
            }
          />
        </>
      )}
      {deck.later.length === 0 ? null : (
        <details
          className="rounded-md border px-3 py-2"
          data-testid="later-list"
        >
          <summary className="cursor-pointer text-sm font-semibold">
            Later{' '}
            <span className="font-mono text-xs text-muted-foreground">
              {deck.later.length}
            </span>
          </summary>
          <ul className="mt-2 grid gap-2">
            {deck.later.map((l) => (
              <li
                key={l.ticket}
                className="flex min-w-0 items-center gap-2"
                data-later={l.ticket}
              >
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm">
                    <span className="font-mono text-xs">{l.ticket}</span>{' '}
                    {l.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {l.label}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!can || sending.has(`later ${l.ticket}`)}
                  onClick={() => void actions.clearLater(l.ticket)}
                >
                  Clear
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};
