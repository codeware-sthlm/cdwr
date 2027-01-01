import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@codeware/shared/ui/shadcn/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@codeware/shared/ui/shadcn/components/dropdown-menu';
import { Separator } from '@codeware/shared/ui/shadcn/components/separator';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeftRight,
  ImageOff,
  Lightbulb,
  MessageCircle,
  PanelRight,
  PanelRightClose
} from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { localDay } from '../../supabase';
import { dayTime } from '../format';
import { LANES } from '../types';
import type { Press } from '../view/needs-buttons';
import {
  DISCARD_WORDS,
  type Reel,
  type ReelCard,
  type ReelState,
  SCREENING_FILTERS,
  type ScreeningFilter,
  type ScreeningLane,
  filmstrip,
  reelBusy,
  reelOrder,
  reelPresses,
  reelStep,
  screenings,
  stageCard
} from '../view/reel';

import { keyForPage } from './key-guard';
import { ReasonPills } from './reason-pills';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';
import { splitFromPointer, splitKey, useSplit } from './use-split';

type Side = 'before' | 'after';

type Props = {
  /** Null before the ideas have loaded */
  reel: Reel | null;
  /** The card the hash names; null for the first to decide */
  ticket: string | null;
  /** The time the reel was built at, which decides what today is */
  now: Date;
  /** When the next reel comes, or why none will; null from a host that does not say */
  nextLine: string | null;
  /** Whether the desk can send commands: Yes and No then decide the card itself, else they open the ticket in Linear */
  canCommand: boolean;
  /** Puts a card on the stage, and its id in the hash */
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
};

/** The muted line above the reel: when the next one comes, or why none will */
const NextLine = ({ line }: { line: string | null }) =>
  line ? <p className="text-sm text-muted-foreground">{line}</p> : null;

/** How far a swipe goes before it counts, in px */
const SWIPE_PX = 60;

/** Where the open overview is kept, per viewer */
const OVERVIEW_KEY = 'aq-cinema-overview';

/** Whether the overview is open: by default, and when storage cannot be read */
const readOverview = (): boolean => {
  try {
    return localStorage.getItem(OVERVIEW_KEY) !== 'closed';
  } catch {
    return true;
  }
};

const writeOverview = (open: boolean): void => {
  try {
    localStorage.setItem(OVERVIEW_KEY, open ? 'open' : 'closed');
  } catch {
    // Kept for this visit only
  }
};

/** An open card on the stage gets `stage`, the rest their state's tone */
const dot = cva('inline-block size-2 flex-none rounded-full', {
  variants: {
    state: {
      stage: 'bg-warn',
      deciding: 'bg-muted-foreground/40',
      yes: 'bg-ok',
      no: 'bg-muted-foreground'
    } satisfies Record<ReelState['kind'] | 'stage', string>
  }
});

const dotState = (state: ReelState['kind'], onStage: boolean) =>
  state === 'deciding' && onStage ? 'stage' : state;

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

/** One day's cards as a row of frames, and while the overview is shut a menu of the earlier days' */
const Filmstrip = ({
  label,
  isToday,
  cards,
  earlier,
  current,
  onSelect
}: {
  /** The strip's day, `Today · Dec 20` */
  label: string;
  /** Whether the strip shows today; else the newest day that has cards */
  isToday: boolean;
  cards: readonly ReelCard[];
  /** The other earlier days' cards, for the menu; none when the overview shows them */
  earlier: readonly ReelCard[];
  current: string;
  onSelect: (ticket: string) => void;
}) => (
  <nav
    aria-label={isToday ? "Today's reel" : `${label} reel`}
    className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1"
  >
    <span className="flex-none px-2 text-xs font-medium text-muted-foreground">
      {label}
    </span>
    {cards.map((c) => (
      <button
        key={c.ticket}
        type="button"
        data-ticket={c.ticket}
        aria-current={c.ticket === current ? 'true' : undefined}
        className={cn(
          'flex h-8 min-w-32 flex-1 items-center gap-2 rounded-md px-3 text-xs text-muted-foreground hover:bg-muted',
          c.ticket === current && 'bg-muted text-foreground'
        )}
        onClick={() => onSelect(c.ticket)}
      >
        <span
          className={dot({
            state: dotState(c.state.kind, c.ticket === current)
          })}
          aria-hidden="true"
        />
        <span className="truncate">{c.title}</span>
      </button>
    ))}
    {earlier.length ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="flex-none text-muted-foreground"
          >
            Earlier screenings
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-72"
          aria-label="Earlier screenings"
        >
          {earlier.map((c) => (
            <DropdownMenuItem
              key={c.ticket}
              data-ticket={c.ticket}
              onSelect={() => onSelect(c.ticket)}
            >
              <span
                className={dot({
                  state: dotState(c.state.kind, c.ticket === current)
                })}
                aria-hidden="true"
              />
              <span className="truncate">{c.title}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null}
  </nav>
);

/** The screenings: every card grouped by day, filtered, the one on the stage highlighted */
const Overview = ({
  reel,
  current,
  today,
  onSelect,
  onCollapse
}: {
  reel: Reel;
  current: string;
  /** The reel's current day, `YYYY-MM-DD` */
  today: string;
  onSelect: (ticket: string) => void;
  onCollapse: () => void;
}) => {
  const [filter, setFilter] = useState<ScreeningFilter>('all');
  const [lane, setLane] = useState<ScreeningLane>(null);
  // Days the viewer or the stage opened or folded, over the default
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  // A card put on the stage opens its day, so its highlighted row shows
  const [staged, setStaged] = useState(current);
  if (staged !== current) {
    setStaged(current);
    const day = reelOrder(reel).find((c) => c.ticket === current)?.day;
    if (day) setOpened((o) => ({ ...o, [day]: true }));
  }
  const view = screenings(reel, filter, today, lane);
  const names: Record<ScreeningFilter, string> = {
    all: 'All',
    open: `Open ${view.counts.open}`,
    yes: `Yes ${view.counts.yes}`,
    no: `No ${view.counts.no}`
  };
  return (
    <aside
      aria-label="Screenings"
      className="flex w-72 flex-none flex-col gap-2 rounded-xl border bg-card p-3 max-xl:hidden"
    >
      <div className="flex items-center gap-2 px-1">
        <h2 className="font-semibold">Screenings</h2>
        <span className="text-xs text-muted-foreground">
          {view.total} ideas
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          aria-label="Collapse overview"
          onClick={onCollapse}
        >
          <PanelRightClose />
        </Button>
      </div>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={0}
        aria-label="Filter screenings"
        className="w-full"
        value={filter}
        onValueChange={(v) => {
          const next = SCREENING_FILTERS.find((f) => f === v);
          if (next) setFilter(next);
        }}
      >
        {SCREENING_FILTERS.map((f) => (
          <ToggleGroupItem key={f} value={f} className="flex-1">
            {names[f]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        aria-label="Filter screenings by lane"
        className="w-full"
        value={lane ?? 'all'}
        onValueChange={(v) => setLane(LANES.find((l) => l === v) ?? null)}
      >
        <ToggleGroupItem value="all" className="flex-1">
          All lanes
        </ToggleGroupItem>
        {LANES.map((l) => (
          <ToggleGroupItem key={l} value={l} className="flex-1">
            {l}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {view.days.map((d, i) => (
        <Collapsible
          key={d.day}
          // The two newest days start open, and any day holding the card on the stage
          open={
            opened[d.day] ?? (i < 2 || d.rows.some((r) => r.ticket === current))
          }
          onOpenChange={(next) => setOpened((o) => ({ ...o, [d.day]: next }))}
          className="flex flex-col gap-1"
        >
          <CollapsibleTrigger className="flex items-center justify-between px-1 pt-2 text-xs font-medium text-muted-foreground">
            <span>{d.label}</span>
            <span className="flex items-center gap-1 font-normal">
              {d.decided} of {d.total}
              <ChevronDown className="size-3" />
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-0.5">
            {d.rows.map((r) => (
              <button
                key={r.ticket}
                type="button"
                data-ticket={r.ticket}
                aria-current={r.ticket === current ? 'true' : undefined}
                className={cn(
                  'flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted',
                  r.ticket === current && 'bg-muted'
                )}
                onClick={() => onSelect(r.ticket)}
              >
                <span
                  className={cn(
                    'mt-1.5',
                    dot({
                      state: dotState(r.state, r.ticket === current)
                    })
                  )}
                  aria-hidden="true"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="line-clamp-2">{r.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {r.kind} · {r.outcome}
                  </span>
                </span>
              </button>
            ))}
          </CollapsibleContent>
        </Collapsible>
      ))}
    </aside>
  );
};

/** A side's caption words, under the split and above a single shot */
const Caption = ({ side }: { side: Side }) => (
  <>
    <span className="font-semibold text-foreground">
      {side === 'before' ? 'Before' : 'After'}
    </span>{' '}
    {side === 'before' ? 'on main today' : 'as suggested'}
  </>
);

/** The name of the button that opens a side in the viewer */
const enlargeLabel = (card: ReelCard, side: Side): string =>
  `Enlarge ${card.ticket} ${side}`;

/** One side of a ui card: its image, or a note where the render failed */
const Shot = ({
  card,
  side,
  shown,
  onEnlarge
}: {
  card: ReelCard;
  side: Side;
  /** Below 1280 only the chosen side shows */
  shown: boolean;
  /** Opens the shot in the viewer, with the button to return focus to */
  onEnlarge: (side: Side, opener: HTMLElement) => void;
}) => {
  const url = side === 'before' ? card.before : card.after;
  return (
    <figure
      data-side={side}
      className={cn('flex min-w-0 flex-col gap-1.5', !shown && 'max-xl:hidden')}
    >
      <figcaption className="text-xs text-muted-foreground">
        <Caption side={side} />
      </figcaption>
      {url ? (
        <button
          type="button"
          aria-label={enlargeLabel(card, side)}
          className="block cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(e) => onEnlarge(side, e.currentTarget)}
        >
          <img
            src={url}
            alt={`${card.ticket} ${side}`}
            loading="lazy"
            className="w-full rounded-md border bg-muted"
          />
        </button>
      ) : (
        <div className="flex aspect-video items-center justify-center gap-2 rounded-md border bg-muted text-sm text-muted-foreground">
          <ImageOff className="size-4" aria-hidden="true" />
          No image: the render failed
        </div>
      )}
    </figure>
  );
};

/**
 * A ui card with both sides as one shot: the after image over the before image, clipped at a line
 * the viewer drags, or moves with the keys on its handle. The captions under it open the viewer
 */
const Split = ({
  card,
  before,
  after,
  pos,
  onSplit,
  onEnlarge
}: {
  card: ReelCard;
  before: string;
  after: string;
  /** Where the line is, in % from the left: before shows left of it */
  pos: number;
  onSplit: (pos: number) => void;
  onEnlarge: (side: Side, opener: HTMLElement) => void;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const follow = (e: PointerEvent<HTMLElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) onSplit(splitFromPointer(e.clientX, rect));
  };
  const stop = () => {
    dragging.current = false;
  };
  const shown = Math.round(pos);
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <div
        ref={box}
        // A drag here moves the line and is never a swipe; Stage skips it like the pips. A vertical touch still scrolls
        data-reel-split=""
        className="relative grid cursor-ew-resize touch-pan-y overflow-hidden rounded-md border bg-muted select-none"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          dragging.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          // A press on the handle grabs it where it is, rather than jumping it under the pointer
          const onHandle =
            e.target instanceof Element &&
            e.target.closest('[data-reel-handle]') !== null;
          if (!onHandle) follow(e);
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return;
          // A release that never arrived: a hover is no drag
          if (e.buttons === 0) return stop();
          follow(e);
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
      >
        {/* Both in one grid cell, so the box is as tall as the taller shot and neither is cut off */}
        <img
          src={before}
          alt={`${card.ticket} before`}
          draggable={false}
          className="col-start-1 row-start-1 w-full self-start"
        />
        <img
          src={after}
          alt={`${card.ticket} after`}
          draggable={false}
          className="col-start-1 row-start-1 w-full self-start"
          style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-background shadow"
          style={{ left: `${pos}%` }}
        />
        <div
          role="slider"
          tabIndex={0}
          aria-label="Split between before and after"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={shown}
          aria-valuetext={`${shown} % before`}
          data-reel-handle=""
          className="absolute top-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-background shadow outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: `${pos}%` }}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const next = splitKey(e.key, e.shiftKey, pos);
            if (next === null) return;
            // Handled here, so the page's ← No and → Yes never decide from the handle
            e.preventDefault();
            onSplit(next);
          }}
        >
          <ChevronsLeftRight className="size-4" aria-hidden="true" />
        </div>
      </div>
      <figcaption className="flex justify-between gap-2 text-xs text-muted-foreground">
        {(['before', 'after'] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-label={enlargeLabel(card, side)}
            className="cursor-zoom-in rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(e) => onEnlarge(side, e.currentTarget)}
          >
            <Caption side={side} />
          </button>
        ))}
      </figcaption>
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

/** Pips on the phone card: one button per card, the current one filled, between a previous and a next button */
const Pips = ({
  cards,
  current,
  onSelect
}: {
  cards: readonly ReelCard[];
  current: string;
  onSelect: (ticket: string) => void;
}) => {
  const at = cards.findIndex((c) => c.ticket === current);
  // The same order j and k step through
  const prev = cards[at - 1];
  const next = cards[at + 1];
  return (
    <nav
      data-reel-pips=""
      className="flex items-center justify-center gap-1 xl:hidden"
      aria-label={`Card ${at + 1} of ${cards.length}`}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Previous card"
        data-reel-prev=""
        // aria-disabled keeps focus on the button when a press reaches the end
        aria-disabled={!prev}
        className="aria-disabled:opacity-50"
        onClick={() => prev && onSelect(prev.ticket)}
      >
        <ChevronLeft />
      </Button>
      <div className="flex flex-wrap items-center justify-center">
        {cards.map((c) => (
          <button
            key={c.ticket}
            type="button"
            data-pip={c.ticket}
            aria-label={`Show ${c.ticket}`}
            aria-current={c.ticket === current ? 'true' : undefined}
            // A tap target only: the keys have Previous and Next, and j and k
            tabIndex={-1}
            className="rounded-full p-2.5 outline-none"
            onClick={() => onSelect(c.ticket)}
          >
            <span
              className={cn(
                'block size-1.5 rounded-full bg-muted-foreground/40',
                c.ticket === current && 'bg-foreground'
              )}
            />
          </button>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Next card"
        data-reel-next=""
        aria-disabled={!next}
        className="aria-disabled:opacity-50"
        onClick={() => next && onSelect(next.ticket)}
      >
        <ChevronRight />
      </Button>
    </nav>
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

/** The idea's chat thread, one line above the buttons, with a link that opens it */
const ThreadLine = ({
  card,
  now,
  onOpen
}: {
  card: ReelCard;
  now: Date;
  onOpen: () => void;
}) =>
  card.thread ? (
    <div
      className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"
      data-reel-thread={card.thread.id}
    >
      <MessageCircle className="size-4 flex-none" aria-hidden="true" />
      <span className="truncate">{card.thread.title}</span>
      <span className="flex-none">
        · {dayTime(Date.parse(card.thread.at), now.getTime())}
      </span>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto flex-none p-0"
        onClick={onOpen}
      >
        Open thread
      </Button>
    </div>
  ) : null;

const Actions = ({
  card,
  canCommand,
  now,
  onPress
}: {
  card: ReelCard;
  canCommand: boolean;
  now: Date;
  onPress: (press: Press) => void;
}) => {
  const presses = reelPresses(card, canCommand);
  const busy = reelBusy(card, canCommand);
  const busyLabel = busy ? busyText(card) : null;
  const thread = presses.thread;
  const threadLine = (
    <ThreadLine
      card={card}
      now={now}
      onOpen={() => thread && onPress(thread)}
    />
  );
  // The chat needs no commands, so Ask stays while a Yes or No is on its way
  const ask = (size: 'default' | 'lg') => (
    <Button
      type="button"
      variant={size === 'lg' ? 'ghost' : 'outline'}
      size={size}
      onClick={() => onPress(presses.ask)}
    >
      <MessageCircle />
      Ask
    </Button>
  );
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
      <>
        {threadLine}
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={STATE_TONE[card.state.kind]}>
            {stateText(card.state)}
          </StatusBadge>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onPress(presses.linear)}
          >
            Open in Linear
          </Button>
        </div>
      </>
    );
  return (
    <>
      {threadLine}
      {/* At 1280 and up: No with its reasons as one group, then Ask and Yes apart */}
      <div className="flex flex-wrap items-start gap-3 max-xl:hidden">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-muted/30 p-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onPress(presses.no(null))}
            >
              {busyLabel ?? 'No'}
            </Button>
            <Separator orientation="vertical" className="mx-0.5 h-5" />
            <ReasonPills
              lead="No, because"
              words={DISCARD_WORDS}
              disabled={busy}
              onPick={(w) => onPress(presses.no(w))}
            />
          </div>
          <span className="pl-1 text-xs text-muted-foreground">
            A reason is one click and says No. Tomorrow&apos;s ideas learn from
            it.
          </span>
        </div>
        <span className="flex-1" />
        {note}
        {ask('default')}
        <Button
          type="button"
          disabled={busy}
          onClick={() => onPress(presses.yes)}
        >
          {busyLabel ?? 'Yes, build it'}
        </Button>
      </div>
      {/* Below 1280: two big buttons, as a swipe does, and Ask quietly under them */}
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
        {ask('lg')}
      </div>
    </>
  );
};

/** A shot full screen at its natural size, scrolling when it is larger than the screen */
const Viewer = ({
  card,
  side,
  onSide,
  onClose,
  onCloseAutoFocus
}: {
  card: ReelCard;
  side: Side;
  onSide: (side: Side) => void;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) => {
  const url = side === 'before' ? card.before : card.after;
  const other: Side = side === 'after' ? 'before' : 'after';
  // A side whose render failed has nothing to show
  const hasOther = (other === 'before' ? card.before : card.after) !== null;
  const body = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="flex h-11/12 w-11/12 max-w-none flex-col sm:max-w-none"
        onOpenAutoFocus={(e) => {
          // Focus the image, so space turns the side rather than pressing a button
          e.preventDefault();
          body.current?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={(e) => {
          if (e.key !== ' ') return;
          // The toggle's items turn the side; other buttons keep their own space
          if (
            e.target instanceof HTMLButtonElement &&
            e.target.getAttribute('role') !== 'radio'
          )
            return;
          e.preventDefault();
          if (hasOther) onSide(other);
        }}
      >
        <DialogHeader className="flex-none pr-10">
          <DialogTitle>
            {side === 'before' ? 'Before' : 'After'} · {card.ticket}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {card.title}
          </DialogDescription>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            aria-label="Show in viewer"
            value={side}
            onValueChange={(v) => {
              if (v === 'before' || v === 'after') onSide(v);
            }}
          >
            <ToggleGroupItem value="before" disabled={!card.before}>
              Before
            </ToggleGroupItem>
            <ToggleGroupItem value="after" disabled={!card.after}>
              After
            </ToggleGroupItem>
          </ToggleGroup>
        </DialogHeader>
        <div
          ref={body}
          role="region"
          aria-label="Shot"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted outline-none"
        >
          {url ? (
            <img
              src={url}
              alt={`${card.ticket} ${side}`}
              className="max-w-none"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
};

const Stage = ({
  card,
  cards,
  side,
  split,
  viewer,
  canCommand,
  now,
  onSide,
  onSplit,
  onViewer,
  onSelect,
  onPress
}: {
  card: ReelCard;
  cards: readonly ReelCard[];
  /** The side shown below 1280 on a card with a failed render */
  side: Side;
  /** Where the split line is on a card with both sides */
  split: number;
  /** The side open in the viewer, if any */
  viewer: Side | null;
  canCommand: boolean;
  now: Date;
  onSide: (side: Side) => void;
  onSplit: (pos: number) => void;
  onViewer: (side: Side | null) => void;
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
}) => {
  const from = useRef<number | null>(null);
  // The shot button that opened the viewer, which gets focus back on close
  const opener = useRef<HTMLElement | null>(null);
  const enlarge = (shot: Side, button: HTMLElement) => {
    opener.current = button;
    onViewer(shot);
  };
  const down = (e: PointerEvent<HTMLElement>) => {
    // A press on the pips or the split is never a swipe; one on a single shot still is, as it fills the card
    const onOwn =
      e.target instanceof Element &&
      e.target.closest('[data-reel-pips], [data-reel-split]') !== null;
    from.current =
      e.pointerType === 'mouse' || viewer || onOwn ? null : e.clientX;
  };
  // A swipe does what the buttons do: right is Yes, left is No; a decided card has nothing to swipe
  const up = (e: PointerEvent<HTMLElement>) => {
    const start = from.current;
    from.current = null;
    // The viewer's pointer events bubble here through its portal
    if (viewer) return;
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
      <Pips cards={cards} current={card.ticket} onSelect={onSelect} />
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="font-mono">
          {card.ticket}
        </Badge>
        {(card.lane ?? card.area) ? (
          <Badge variant="secondary">{card.lane ?? card.area}</Badge>
        ) : null}
        <Badge variant="secondary">{card.kind}</Badge>
        {card.wild ? <StatusBadge tone="review">wild</StatusBadge> : null}
        <StatusBadge tone={STATE_TONE[card.state.kind]}>
          {stateText(card.state)}
        </StatusBadge>
      </div>
      <h2 className="text-lg font-semibold">{card.title}</h2>
      {card.kind === 'ui' ? (
        <>
          {card.before && card.after ? (
            <Split
              card={card}
              before={card.before}
              after={card.after}
              pos={split}
              onSplit={onSplit}
              onEnlarge={enlarge}
            />
          ) : (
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
                <Shot
                  card={card}
                  side="before"
                  shown={side === 'before'}
                  onEnlarge={enlarge}
                />
                <Shot
                  card={card}
                  side="after"
                  shown={side === 'after'}
                  onEnlarge={enlarge}
                />
              </div>
            </>
          )}
          {viewer ? (
            <Viewer
              card={card}
              side={viewer}
              onSide={onViewer}
              onClose={() => onViewer(null)}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                opener.current?.focus();
              }}
            />
          ) : null}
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
      <Actions
        card={card}
        canCommand={canCommand}
        now={now}
        onPress={onPress}
      />
    </Card>
  );
};

const CONTROLS =
  'button, a[href], input, select, textarea, summary, [role="radio"], [role="button"], [role="menuitem"], [role="tab"]';

/** Whether focus is on a control outside the stage or on its pips, which keep their arrow keys: ← and → decide only from the stage or the page */
const onOtherControl = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(CONTROLS) !== null &&
  (target.closest('[data-stage]') === null ||
    target.closest('[data-reel-pips]') !== null);

/** At 1280 and up both shots of a card with a failed render show, so space has nothing to turn */
const bothSides = (): boolean =>
  window.matchMedia('(min-width: 1280px)').matches;

/**
 * The Cinema page: today's reel as a filmstrip above the card on the stage, and the Overview panel
 * of every screening beside them from 1280 up; one card a screen below that. A ui card shows before
 * and after as one shot split by a line the viewer drags; ← and → on its handle move the line.
 * Elsewhere ← is No, → is Yes (from the stage or the page, not from another control), space jumps
 * the line to all before or all after, j and k move through the reel
 */
export const SuggestionReel = ({
  reel,
  ticket,
  now,
  nextLine,
  canCommand,
  onSelect,
  onPress
}: Props) => {
  const card = reel ? stageCard(reel, ticket) : null;
  const today = localDay(now);
  const [overview, setOverview] = useState(readOverview);
  const toggleOverview = (open: boolean) => {
    setOverview(open);
    writeOverview(open);
  };
  // The side belongs to the card it was chosen on: each card opens on its after side
  const [chosen, setChosen] = useState<{ ticket: string; side: Side } | null>(
    null
  );
  const side: Side =
    chosen && chosen.ticket === card?.ticket ? chosen.side : 'after';
  const choose = (next: Side) => {
    if (card) setChosen({ ticket: card.ticket, side: next });
  };
  // The split line belongs to its card too: each card opens at the middle
  const split = useSplit(card?.ticket ?? null);

  // The viewer belongs to the card it was opened on, like the side
  const [opened, setOpened] = useState<{ ticket: string; side: Side } | null>(
    null
  );
  const viewer: Side | null =
    opened && opened.ticket === card?.ticket ? opened.side : null;
  const view = (next: Side | null) => {
    setOpened(card && next ? { ticket: card.ticket, side: next } : null);
  };
  // A card leaving the stage drops its viewer, so returning to it does not reopen it
  const [staged, setStaged] = useState(card?.ticket);
  if (staged !== card?.ticket) {
    setStaged(card?.ticket);
    setOpened(null);
  }

  useEffect(() => {
    if (!reel || !card) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // The viewer keeps the keys while it is open
      if (viewer) return;
      if (!keyForPage(e.target)) return;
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
          if (onOtherControl(e.target)) return;
          if (deciding) onPress(presses.no(null));
          break;
        case 'ArrowRight':
          if (onOtherControl(e.target)) return;
          if (deciding) onPress(presses.yes);
          break;
        case ' ':
          // A focused button keeps its own space
          if (e.target instanceof HTMLButtonElement || card.kind !== 'ui')
            return;
          if (card.before && card.after) {
            split.jump();
            break;
          }
          if (bothSides()) return;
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
  }, [reel, card, side, split, viewer, canCommand, onSelect, onPress]);

  if (!reel) return <Loading />;
  if (!card)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <NextLine line={nextLine} />
        <Card className="gap-0 py-0 ring-border">
          <Nothing title="Nothing on screen today" icon={<Lightbulb />} />
        </Card>
      </div>
    );
  const strip = filmstrip(reel, today);
  return (
    <div className="flex min-w-0 items-start gap-4" data-reel>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <NextLine line={nextLine} />
        <div className="flex items-center gap-2 max-xl:hidden">
          <Filmstrip
            label={strip.label}
            isToday={reel.today.length > 0}
            cards={strip.cards}
            earlier={overview ? [] : strip.rest}
            current={card.ticket}
            onSelect={onSelect}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={overview}
            className={cn('flex-none', overview && 'bg-muted')}
            onClick={() => toggleOverview(!overview)}
          >
            <PanelRight />
            Overview
          </Button>
        </div>
        <Stage
          card={card}
          cards={reelOrder(reel)}
          side={side}
          split={split.pos}
          viewer={viewer}
          canCommand={canCommand}
          now={now}
          onSide={choose}
          onSplit={split.set}
          onViewer={view}
          onSelect={onSelect}
          onPress={onPress}
        />
      </div>
      {overview ? (
        <Overview
          reel={reel}
          current={card.ticket}
          today={today}
          onSelect={onSelect}
          onCollapse={() => toggleOverview(false)}
        />
      ) : null}
    </div>
  );
};
