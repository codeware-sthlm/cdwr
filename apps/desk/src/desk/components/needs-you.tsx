import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle
} from '@codeware/shared/ui/shadcn/components/item';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cva } from 'class-variance-authority';
import { Inbox } from 'lucide-react';

import type { Model } from '../model';
import type { DeskState } from '../state';
import { type Press, type RowButton, rowButtons } from '../view/needs-buttons';
import type { NeedsKind, NeedsRow } from '../view/overview';

/** The rows the card shows on a desktop and on a phone; the rest are behind "open all" */
export const DESKTOP_ROWS = 6;
export const PHONE_ROWS = 3;

const kindBadge = cva('', {
  variants: {
    kind: {
      review: 'border-review/25 bg-review/12 text-review-text',
      plan: 'border-info/25 bg-info/12 text-info-text',
      question: 'border-warn/25 bg-warn/12 text-warn-text',
      idea: 'border-warn/25 bg-warn/12 text-warn-text',
      request: 'border-warn/25 bg-warn/12 text-warn-text',
      'hand-offs': 'border-warn/25 bg-warn/12 text-warn-text',
      label: 'text-foreground',
      approved: 'text-muted-foreground',
      gap: 'text-foreground',
      cleanup: 'text-foreground'
    }
  }
});

const KIND_TEXT: Record<NeedsKind, string> = {
  review: 'Review',
  plan: 'Plan',
  question: 'Question',
  idea: 'Idea',
  request: 'Request',
  'hand-offs': 'Hand-offs',
  label: 'Label',
  approved: 'Approved',
  gap: 'Gap',
  cleanup: 'Cleanup'
};

const rowStyle = cva('rounded-none border-0 border-t px-4 py-2.5', {
  variants: {
    kind: {
      idea: 'bg-warn/5',
      other: ''
    },
    // Past the phone's rows: only a desktop shows it
    late: { true: 'max-md:hidden', false: '' }
  }
});

const PressButton = ({
  button,
  primary,
  className,
  onPress
}: {
  button: RowButton;
  primary: boolean;
  className?: string;
  onPress: (press: Press) => void;
}) => (
  <Button
    type="button"
    size="sm"
    variant={primary ? 'default' : 'outline'}
    className={className}
    disabled={button.disabled}
    title={button.title}
    data-press={button.press.kind}
    onClick={() => onPress(button.press)}
  >
    {button.label}
  </Button>
);

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  rows: readonly NeedsRow[];
  onPress: (press: Press) => void;
  /** Opens the Waiting sheet with its snoozed fold open */
  onSnoozed: () => void;
  /** Goes to the Needs you page */
  onAll: () => void;
};

/** The card of what waits on you, furthest along first, each row with the buttons to settle it */
export const NeedsYou = ({
  m,
  state,
  now,
  rows,
  onPress,
  onSnoozed,
  onAll
}: Props) => {
  const all = m.runs ? rows : [];
  const awake = all.filter((r) => !r.snoozed);
  const snoozed = all.length - awake.length;
  const count = awake.filter((r) => r.kind !== 'approved').length;
  const shown = awake.slice(0, DESKTOP_ROWS);
  const phoneMore = awake.length - PHONE_ROWS;
  const deskMore = awake.length - DESKTOP_ROWS;
  return (
    <Card className="gap-0 py-0" aria-label="Needs you">
      <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
        <h2 className="text-sm font-semibold">Needs you</h2>
        {m.runs && count ? (
          <Badge variant="warning" className="bg-warn/12">
            {count}
          </Badge>
        ) : null}
        <span className="text-muted-foreground text-xs max-md:hidden">
          furthest along first
        </span>
        {snoozed ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="text-muted-foreground ml-auto h-auto p-0 text-xs"
            onClick={onSnoozed}
          >
            Snoozed · {snoozed}
          </Button>
        ) : null}
      </div>
      {!m.runs ? (
        <p className="text-muted-foreground border-t px-4 py-4 text-sm">
          Loading…
        </p>
      ) : shown.length ? (
        <>
          {shown.map((r, n) => (
            <NeedsItem
              key={r.ticket + r.kind}
              m={m}
              state={state}
              r={r}
              now={now}
              late={n >= PHONE_ROWS}
              onPress={onPress}
            />
          ))}
          {phoneMore > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground h-10 rounded-none border-t text-xs md:hidden"
              onClick={onAll}
            >
              + {phoneMore} more · open all
            </Button>
          ) : null}
          {deskMore > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground h-10 rounded-none border-t text-xs max-md:hidden"
              onClick={onAll}
            >
              + {deskMore} more · open all
            </Button>
          ) : null}
          <p className="text-muted-foreground mt-auto border-t px-4 py-2.5 text-[11.5px] max-md:hidden">
            Answering unblocks the next run · wait age from activity gate events
          </p>
        </>
      ) : (
        <Empty className="border-t py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox />
            </EmptyMedia>
            <EmptyTitle>Nothing waits on you</EmptyTitle>
            <EmptyDescription>
              A plan, a question or a PR for you shows up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </Card>
  );
};

const NeedsItem = ({
  m,
  state,
  r,
  now,
  late,
  onPress
}: {
  m: Model;
  state: DeskState;
  r: NeedsRow;
  now: Date;
  late: boolean;
  onPress: (press: Press) => void;
}) => {
  const { primary, secondary } = rowButtons(m, state, r, now.getTime());
  return (
    <Item
      size="sm"
      className={rowStyle({ kind: r.kind === 'idea' ? 'idea' : 'other', late })}
      data-kind={r.kind}
    >
      <ItemMedia className="w-[76px] justify-start max-md:w-auto">
        <Badge variant="muted" className={kindBadge({ kind: r.kind })}>
          {KIND_TEXT[r.kind]}
        </Badge>
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="w-full min-w-0 gap-0 truncate text-[13.5px] font-normal">
          <span className="truncate">
            <span className="font-mono font-semibold">{r.ticket}</span>
            {r.title ? ` · ${r.title}` : ''}
          </span>
        </ItemTitle>
        {r.sub ? (
          <ItemDescription className="truncate text-xs">
            {r.sub}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {r.ageMs === null ? null : (
        <span className="text-muted-foreground font-mono text-xs">
          {shortAge(r.ageMs / 6e4)}
        </span>
      )}
      <ItemActions className="gap-1.5">
        <PressButton
          button={primary}
          primary={
            r.action.kind === 'merge' ||
            r.action.kind === 'approve' ||
            r.action.kind === 'accept'
          }
          onPress={onPress}
        />
        {secondary ? (
          <PressButton
            button={secondary}
            primary={false}
            className="max-md:hidden"
            onPress={onPress}
          />
        ) : null}
      </ItemActions>
    </Item>
  );
};
