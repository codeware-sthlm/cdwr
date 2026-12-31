import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cva } from 'class-variance-authority';
import { ChevronRight } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { LOOP_KIND_TEXT, type Loop, type LoopKind } from '../view/loops';
import {
  type Press,
  type RowButton,
  loopEmphasis
} from '../view/needs-buttons';

import { PressButton } from './row-actions';

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>['variant']>;

/** The age of a loop, from when it began; empty when the source does not say */
export const ageOf = (since: string | null, now: Date): string => {
  if (since === null) return '';
  const at = Date.parse(since);
  return Number.isNaN(at) ? '' : shortAge((now.getTime() - at) / 6e4);
};

/** The colour of each kind's badge: broken kinds red, what waits on you amber (a review brand), what the agent is on quiet */
export const LOOP_KIND_VARIANT: Record<LoopKind, BadgeVariant> = {
  'apply-stopped': 'destructive',
  'before-merge': 'brand',
  'after-merge': 'muted',
  handoff: 'warning',
  'deploy-failed': 'destructive',
  'merge-queue': 'destructive',
  gap: 'destructive',
  'command-refused': 'destructive',
  review: 'brand',
  plan: 'warning',
  question: 'warning',
  label: 'warning',
  request: 'warning',
  approved: 'muted'
};

export const LoopKindBadge = ({
  kind,
  className
}: {
  kind: LoopKind;
  className?: string;
}) => (
  <Badge variant={LOOP_KIND_VARIANT[kind]} className={className}>
    {LOOP_KIND_TEXT[kind]}
  </Badge>
);

/**
 * A loop's two lines: `COD-n · title`, then the detail you would otherwise open the ticket for. A loop
 * without a title says why on its first line. `oneLine` runs both into one, for a row that only watches
 */
export const LoopText = ({
  loop,
  oneLine = false
}: {
  loop: Loop;
  oneLine?: boolean;
}) => {
  const head = loop.title ?? loop.why;
  const detail =
    loop.detail !== null && loop.detail !== head ? loop.detail : null;
  const ticket = loop.ticket ? (
    <>
      <span className="font-mono font-semibold">{loop.ticket}</span>
      {' · '}
    </>
  ) : null;
  // `grid-cols-1` lets the lines truncate instead of widening the row
  return oneLine ? (
    <span className="grid min-w-0 flex-1 grid-cols-1">
      <span className="truncate" data-line="head">
        {ticket}
        {/* Without a title the closing condition is the line, said once */}
        {loop.title === null ? (detail ?? head) : head}
        {loop.title !== null && detail ? (
          <span className="text-muted-foreground"> · {detail}</span>
        ) : null}
      </span>
    </span>
  ) : (
    <span className="grid min-w-0 flex-1 grid-cols-1">
      <span className="truncate text-sm" data-line="head">
        {ticket}
        {head}
      </span>
      {detail ? (
        <span
          className="truncate text-xs text-muted-foreground"
          data-line="detail"
        >
          {detail}
        </span>
      ) : null}
    </span>
  );
};

/** The loop's button, filled when it moves the loop, and the quiet second one beside it */
export const LoopButtons = ({
  loop,
  button,
  secondary,
  onPress
}: {
  loop: Loop;
  button: RowButton;
  secondary: RowButton | null;
  onPress: (press: Press) => void;
}) => (
  <>
    <PressButton
      button={button}
      primary={loopEmphasis(loop, button)}
      onPress={onPress}
    />
    {secondary ? (
      <PressButton button={secondary} primary={false} onPress={onPress} />
    ) : null}
  </>
);

const rowStyle = cva('relative min-w-0', {
  variants: {
    layout: {
      wide: 'flex items-center gap-3 border-t px-4 hover:bg-muted/50',
      narrow: 'grid grid-cols-1 gap-1 px-3 py-2'
    },
    group: { broken: '', waiting: '', watching: '' }
  },
  // The phone's rows keep their own padding and size; only the desktop's watching rows are small
  compoundVariants: [
    { layout: 'wide', group: ['broken', 'waiting'], class: 'py-2.5' },
    {
      layout: 'wide',
      group: 'watching',
      class: 'py-1.5 text-xs text-muted-foreground'
    }
  ]
});

/**
 * One row of an open loops list: the kind badge, the loop's two lines, its age and the slot for its
 * buttons. `wide` is the desktop's row; `narrow` the phone's, with the badge and age above the lines and the
 * buttons below. The row's link covers it; the buttons sit above it
 */
export const LoopRow = ({
  loop,
  now,
  layout,
  onOpen,
  children
}: {
  loop: Loop;
  now: Date;
  layout: 'wide' | 'narrow';
  /** Opens the loop; null for a row nothing opens */
  onOpen: (() => void) | null;
  /** The buttons, and whatever they say */
  children?: ReactNode;
}) => {
  const age = ageOf(loop.since, now);
  const ageText = age ? (
    <span className="font-mono text-xs text-muted-foreground" data-age>
      {age}
    </span>
  ) : null;
  const text = <LoopText loop={loop} oneLine={loop.group === 'watching'} />;
  const open = onOpen ? (
    <button
      type="button"
      className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left text-sm after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      data-open
      onClick={onOpen}
    >
      {text}
      {layout === 'narrow' ? (
        <ChevronRight
          className="size-4 flex-none text-muted-foreground"
          aria-hidden="true"
        />
      ) : null}
    </button>
  ) : (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
      {text}
    </div>
  );
  return (
    <li
      className={rowStyle({ layout, group: loop.group })}
      data-loop={loop.id}
      data-group={loop.group}
    >
      {layout === 'wide' ? (
        <>
          <LoopKindBadge
            kind={loop.kind}
            className="w-28 shrink-0 justify-start"
          />
          {open}
          {ageText}
          {children}
        </>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-1.5">
            <LoopKindBadge kind={loop.kind} />
            <span className="ml-auto flex-none">{ageText}</span>
          </span>
          {open}
          {children}
        </>
      )}
    </li>
  );
};
