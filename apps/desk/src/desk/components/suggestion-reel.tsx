import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { ImageOff, Lightbulb } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';

import type { Press } from '../view/needs-buttons';
import {
  DISCARD_WORDS,
  type Reel,
  type ReelCard,
  type ReelState,
  reelBusy,
  reelOrder,
  reelPresses,
  reelStep,
  stageCard
} from '../view/reel';

import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

type Side = 'before' | 'after';

type Props = {
  /** Null before the ideas have loaded */
  reel: Reel | null;
  /** The card the hash names; null for the first to decide */
  ticket: string | null;
  /** Whether the desk can send commands: Yes and No then decide the card itself, else they open the ticket in Linear */
  canCommand: boolean;
  /** Puts a card on the stage, and its id in the hash */
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
};

/** How far a swipe goes before it counts, in px */
const SWIPE_PX = 60;

const dot = cva('inline-block size-2 flex-none rounded-full', {
  variants: {
    state: {
      deciding: 'bg-warn',
      yes: 'bg-ok',
      no: 'bg-muted-foreground'
    } satisfies Record<ReelState['kind'], string>
  }
});

const stateText = (s: ReelState): string =>
  s.kind === 'deciding'
    ? 'to decide'
    : s.kind === 'yes'
      ? `yes · ${s.label}`
      : s.word
        ? `no · ${s.word}`
        : 'no';

const STATE_TONE = {
  deciding: 'warn',
  yes: 'ok',
  no: 'muted'
} as const satisfies Record<ReelState['kind'], string>;

/** A card's area, kind and wild markers */
const Markers = ({ card }: { card: ReelCard }) => (
  <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
    {card.area ? <span>{card.area}</span> : null}
    <span>{card.kind}</span>
    {card.wild ? <span className="text-review-text">wild</span> : null}
  </span>
);

const ReelList = ({
  title,
  cards,
  current,
  onSelect
}: {
  title: string;
  cards: readonly ReelCard[];
  current: string | null;
  onSelect: (ticket: string) => void;
}) =>
  cards.length ? (
    <section className="flex flex-col gap-1" aria-label={title}>
      <h3 className="px-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {cards.map((c) => (
        <button
          key={c.ticket}
          type="button"
          data-ticket={c.ticket}
          aria-current={c.ticket === current ? 'true' : undefined}
          className={cn(
            'flex flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted',
            c.ticket === current && 'bg-muted'
          )}
          onClick={() => onSelect(c.ticket)}
        >
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className={dot({ state: c.state.kind })} aria-hidden="true" />
            <span className="truncate">{c.title}</span>
          </span>
          <span className="flex items-center gap-2 pl-4">
            <span className="font-mono text-xs text-muted-foreground">
              {c.ticket}
            </span>
            <Markers card={c} />
          </span>
        </button>
      ))}
    </section>
  ) : null;

/** One side of a ui card: its image, or a note where the render failed */
const Shot = ({
  card,
  side,
  shown
}: {
  card: ReelCard;
  side: Side;
  /** Below 1280 only the chosen side shows */
  shown: boolean;
}) => {
  const url = side === 'before' ? card.before : card.after;
  return (
    <figure
      data-side={side}
      className={cn('flex min-w-0 flex-col gap-1.5', !shown && 'max-xl:hidden')}
    >
      <figcaption className="text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">
          {side === 'before' ? 'Before' : 'After'}
        </span>{' '}
        {side === 'before' ? 'on main today' : 'as suggested'}
      </figcaption>
      {url ? (
        <img
          src={url}
          alt={`${card.ticket} ${side}`}
          loading="lazy"
          className="w-full rounded-md border bg-muted"
        />
      ) : (
        <div className="flex aspect-video items-center justify-center gap-2 rounded-md border bg-muted text-sm text-muted-foreground">
          <ImageOff className="size-4" aria-hidden="true" />
          No image: the render failed
        </div>
      )}
    </figure>
  );
};

/** A code card's diff, its added and removed lines in their tones */
const Diff = ({ diff }: { diff: string }) => (
  <pre className="max-h-96 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs">
    {diff.split('\n').map((line, n) => (
      <div
        key={n}
        className={cn(
          line.startsWith('+') && 'text-ok-text',
          line.startsWith('-') && 'text-bad-text',
          line.startsWith('@@') && 'text-info-text'
        )}
      >
        {line || ' '}
      </div>
    ))}
  </pre>
);

/** Pips under the phone card: one per card, the current one filled */
const Pips = ({
  cards,
  current
}: {
  cards: readonly ReelCard[];
  current: string;
}) => {
  const at = cards.findIndex((c) => c.ticket === current);
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-1.5 xl:hidden"
      role="img"
      aria-label={`Card ${at + 1} of ${cards.length}`}
    >
      {cards.map((c) => (
        <span
          key={c.ticket}
          className={cn(
            'size-1.5 rounded-full bg-muted-foreground/40',
            c.ticket === current && 'bg-foreground'
          )}
        />
      ))}
    </div>
  );
};

/** What Yes and No say while their command is on its way or done; the ticket then moves the card on */
const busyText = (card: ReelCard): string | null => {
  switch (card.command.phase) {
    case 'sending':
      return 'sending…';
    case 'pending':
      return 'pending…';
    case 'applied':
      return 'applied';
    case 'idle':
      return null;
  }
};

const Actions = ({
  card,
  canCommand,
  onPress
}: {
  card: ReelCard;
  canCommand: boolean;
  onPress: (press: Press) => void;
}) => {
  const presses = reelPresses(card, canCommand);
  const busy = reelBusy(card, canCommand);
  const busyLabel = busy ? busyText(card) : null;
  const note =
    canCommand && card.command.note ? (
      <span
        className="text-xs text-muted-foreground"
        data-idea-note={card.ticket}
      >
        {card.command.note}
      </span>
    ) : null;
  if (card.state.kind !== 'deciding')
    return (
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={STATE_TONE[card.state.kind]}>
          {stateText(card.state)}
        </StatusBadge>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onPress(presses.comment)}
        >
          Open in Linear
        </Button>
      </div>
    );
  return (
    <>
      {/* At 1280 and up: No with its words, Comment, and Yes */}
      <div className="flex flex-wrap items-center gap-2 max-xl:hidden">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onPress(presses.no(null))}
        >
          {busyLabel ?? 'No'}
        </Button>
        {DISCARD_WORDS.map((w) => (
          <Button
            key={w}
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={busy}
            onClick={() => onPress(presses.no(w))}
          >
            {w}
          </Button>
        ))}
        <span className="flex-1" />
        {note}
        <Button
          type="button"
          variant="ghost"
          onClick={() => onPress(presses.comment)}
        >
          Comment
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={() => onPress(presses.yes)}
        >
          {busyLabel ?? 'Yes, build it'}
        </Button>
      </div>
      {/* Below 1280: two big buttons, as a swipe does */}
      <div className="flex flex-col gap-2 xl:hidden">
        {note}
        <div className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={busy}
            onClick={() => onPress(presses.no(null))}
          >
            {busyLabel ?? 'No'}
          </Button>
          <Button
            type="button"
            size="lg"
            disabled={busy}
            onClick={() => onPress(presses.yes)}
          >
            {busyLabel ?? 'Yes, build it'}
          </Button>
        </div>
      </div>
    </>
  );
};

const Stage = ({
  card,
  cards,
  side,
  canCommand,
  onSide,
  onPress
}: {
  card: ReelCard;
  cards: readonly ReelCard[];
  side: Side;
  canCommand: boolean;
  onSide: (side: Side) => void;
  onPress: (press: Press) => void;
}) => {
  const from = useRef<number | null>(null);
  const down = (e: PointerEvent<HTMLElement>) => {
    from.current = e.pointerType === 'mouse' ? null : e.clientX;
  };
  // A swipe does what the buttons do: right is Yes, left is No; a decided card has nothing to swipe
  const up = (e: PointerEvent<HTMLElement>) => {
    const start = from.current;
    from.current = null;
    if (start === null || card.state.kind !== 'deciding') return;
    if (reelBusy(card, canCommand)) return;
    const dx = e.clientX - start;
    if (Math.abs(dx) < SWIPE_PX) return;
    const presses = reelPresses(card, canCommand);
    onPress(dx > 0 ? presses.yes : presses.no(null));
  };
  return (
    <Card
      className="flex min-w-0 flex-1 touch-pan-y flex-col gap-4 p-4 ring-border"
      data-stage={card.ticket}
      onPointerDown={down}
      onPointerUp={up}
      onPointerCancel={() => {
        from.current = null;
      }}
    >
      <Pips cards={cards} current={card.ticket} />
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="font-mono">
          {card.ticket}
        </Badge>
        {card.area ? <Badge variant="secondary">{card.area}</Badge> : null}
        <Badge variant="secondary">{card.kind}</Badge>
        {card.wild ? <StatusBadge tone="review">wild</StatusBadge> : null}
        <StatusBadge tone={STATE_TONE[card.state.kind]}>
          {stateText(card.state)}
        </StatusBadge>
      </div>
      <h2 className="text-lg font-semibold">{card.title}</h2>
      {card.kind === 'ui' ? (
        <>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            aria-label="Show"
            className="xl:hidden"
            value={side}
            onValueChange={(v) => {
              if (v === 'before' || v === 'after') onSide(v);
            }}
          >
            <ToggleGroupItem value="before">Before</ToggleGroupItem>
            <ToggleGroupItem value="after">After</ToggleGroupItem>
          </ToggleGroup>
          <div className="grid gap-4 xl:grid-cols-2">
            <Shot card={card} side="before" shown={side === 'before'} />
            <Shot card={card} side="after" shown={side === 'after'} />
          </div>
        </>
      ) : card.kind === 'code' && card.diff ? (
        <Diff diff={card.diff} />
      ) : null}
      {card.why ? (
        <p className="text-sm whitespace-pre-line">{card.why}</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          No card for this one: the ticket says what it suggests.
        </p>
      )}
      <Actions card={card} canCommand={canCommand} onPress={onPress} />
    </Card>
  );
};

/** Whether a key is the reel's: never one in a field, or on the tab strip, a menu or a sheet, which keep their own keys */
const forReel = (target: EventTarget | null): boolean =>
  !(
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.closest('[role="tablist"], [role="menu"], [role="dialog"]'))
  );

/** At 1280 and up both sides show, so space has nothing to turn */
const bothSides = (): boolean =>
  window.matchMedia('(min-width: 1280px)').matches;

/**
 * The Suggestions tab: the reel on the left and the card on the stage at 1280 and up, one card a
 * screen below that. ← is No, → is Yes, space turns before and after, j and k move through the reel
 */
export const SuggestionReel = ({
  reel,
  ticket,
  canCommand,
  onSelect,
  onPress
}: Props) => {
  const card = reel ? stageCard(reel, ticket) : null;
  // The side belongs to the card it was chosen on: each card opens on its after side
  const [chosen, setChosen] = useState<{ ticket: string; side: Side } | null>(
    null
  );
  const side: Side =
    chosen && chosen.ticket === card?.ticket ? chosen.side : 'after';
  const choose = (next: Side) => {
    if (card) setChosen({ ticket: card.ticket, side: next });
  };

  useEffect(() => {
    if (!reel || !card) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!forReel(e.target)) return;
      const presses = reelPresses(card, canCommand);
      // A card whose Yes or No is on its way takes no second one
      const deciding =
        card.state.kind === 'deciding' && !reelBusy(card, canCommand);
      const move = (step: 1 | -1) => {
        const next = reelStep(reel, card.ticket, step);
        if (next) onSelect(next.ticket);
      };
      switch (e.key) {
        case 'ArrowLeft':
          if (deciding) onPress(presses.no(null));
          break;
        case 'ArrowRight':
          if (deciding) onPress(presses.yes);
          break;
        case ' ':
          // A focused button keeps its own space
          if (
            e.target instanceof HTMLButtonElement ||
            card.kind !== 'ui' ||
            bothSides()
          )
            return;
          setChosen({
            ticket: card.ticket,
            side: side === 'after' ? 'before' : 'after'
          });
          break;
        case 'j':
          move(1);
          break;
        case 'k':
          move(-1);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [reel, card, side, canCommand, onSelect, onPress]);

  if (!reel) return <Loading />;
  if (!card)
    return (
      <Card className="gap-0 py-0 ring-border">
        <Nothing title="No suggestion" icon={<Lightbulb />} />
      </Card>
    );
  return (
    <div className="flex min-w-0 items-start gap-4" data-reel>
      <nav
        aria-label="Suggestions"
        className="flex w-72 flex-none flex-col gap-3 max-xl:hidden"
      >
        <ReelList
          title="Today"
          cards={reel.today}
          current={card.ticket}
          onSelect={onSelect}
        />
        <ReelList
          title="Earlier"
          cards={reel.earlier}
          current={card.ticket}
          onSelect={onSelect}
        />
      </nav>
      <Stage
        card={card}
        cards={reelOrder(reel)}
        side={side}
        canCommand={canCommand}
        onSide={choose}
        onPress={onPress}
      />
    </div>
  );
};
