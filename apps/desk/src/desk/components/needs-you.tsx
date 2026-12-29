import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle
} from '@codeware/shared/ui/shadcn/components/item';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { ChevronRight, Inbox } from 'lucide-react';

import type { ChatThreadRow } from '../../supabase';
import type { Model } from '../model';
import type { DeskState } from '../state';
import { type Press, rowButtons } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';
import { NEEDS_KIND_TEXT } from '../view/queue';
import { countedRows, settledLast } from '../view/waiting';

import { CardChat } from './card-chat';
import { CopyCommand, type OnCopy, TicketIds } from './copy-command';
import { Inline } from './links';
import { PressButton, RowMenu } from './row-actions';
import { Loading, Nothing } from './states';

/** The rows the card shows on a desktop and on a phone; the rest are behind "open all" */
export const DESKTOP_ROWS = 6;
export const PHONE_ROWS = 3;

const kindBadge = cva('', {
  variants: {
    kind: {
      review: 'border-review/25 bg-review/12 text-review-text',
      plan: 'border-info/25 bg-info/12 text-info-text',
      question: 'border-warn/25 bg-warn/12 text-warn-text',
      request: 'border-warn/25 bg-warn/12 text-warn-text',
      'hand-offs': 'border-warn/25 bg-warn/12 text-warn-text',
      label: 'text-foreground',
      approved: 'text-muted-foreground',
      gap: 'text-foreground',
      cleanup: 'text-foreground'
    }
  }
});

/** A row's kind, in its colours; the list, the snoozed fold and the Focus deck */
export const KindBadge = ({ kind }: { kind: NeedsRow['kind'] }) => (
  <Badge variant="muted" className={kindBadge({ kind })}>
    {NEEDS_KIND_TEXT[kind]}
  </Badge>
);

const rowStyle = cva('rounded-none border-0 border-t px-4 py-2.5', {
  variants: {
    // Past the phone's rows: only a desktop shows it
    late: { true: 'max-md:hidden', false: '' },
    // Done by you since the queue view: it waits on the agent now
    settled: { true: 'text-muted-foreground', false: '' }
  }
});

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  rows: readonly NeedsRow[];
  onPress: (press: Press) => void;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
  /** Opens the Needs you tab with its snoozed fold open */
  onSnoozed: () => void;
  /** Goes to the Needs you page */
  onAll: () => void;
  /** Copies a gap's fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
  /** Opens the pane of a ticket */
  onTicket: (id: string) => void;
};

/** The card of what waits on you, each row with its button to settle it and a menu for the rest */
export const NeedsYou = ({
  m,
  state,
  now,
  rows,
  onPress,
  threads,
  onSnoozed,
  onAll,
  onCopy,
  onTicket
}: Props) => {
  const all = m.runs ? rows : [];
  // A settled row waits on the agent, so it takes a visible slot only after every row still waiting
  const awake = settledLast(all.filter((r) => !r.snoozed));
  const snoozed = all.length - awake.length;
  const count = countedRows(awake).length;
  const shown = awake.slice(0, DESKTOP_ROWS);
  const phoneMore = awake.length - PHONE_ROWS;
  const deskMore = awake.length - DESKTOP_ROWS;
  return (
    <Card
      className="gap-0 py-0 ring-border lg:col-span-3"
      aria-label="Needs you"
    >
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <h2 className="text-sm font-semibold">Needs you</h2>
        {m.runs && count ? (
          <Badge variant="warning" className="bg-warn/12">
            {count}
          </Badge>
        ) : null}
        {snoozed ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="ml-auto h-auto p-0 text-xs text-muted-foreground"
            onClick={onSnoozed}
          >
            Snoozed · {snoozed}
          </Button>
        ) : null}
      </div>
      {!m.runs ? (
        <Loading className="border-t" />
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
              threads={threads}
              onPress={onPress}
              onCopy={onCopy}
              onTicket={onTicket}
            />
          ))}
          {phoneMore > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="h-10 rounded-none border-t text-xs text-muted-foreground md:hidden"
              onClick={onAll}
            >
              + {phoneMore} more · open all
            </Button>
          ) : null}
          {deskMore > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="h-10 rounded-none border-t text-xs text-muted-foreground max-md:hidden"
              onClick={onAll}
            >
              + {deskMore} more · open all
            </Button>
          ) : null}
        </>
      ) : (
        <Nothing
          title="Nothing waits on you"
          icon={<Inbox />}
          className="border-t"
        />
      )}
    </Card>
  );
};

/** The snoozed rows in a fold under the Needs you rows, each with its Wake button and the note a refusal left; nothing without a snoozed row */
export const SnoozedFold = ({
  m,
  state,
  rows,
  open,
  onOpen,
  onPress
}: {
  m: Model;
  state: DeskState;
  rows: readonly NeedsRow[];
  open: boolean;
  onOpen: (open: boolean) => void;
  onPress: (press: Press) => void;
}) =>
  rows.length ? (
    <Collapsible open={open} onOpenChange={onOpen}>
      <CollapsibleTrigger asChild>
        <Button
          id="snoozed"
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
        >
          <ChevronRight
            className={cn('transition-transform', open && 'rotate-90')}
          />
          Snoozed · {rows.length}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Card className="gap-0 py-0 ring-border" aria-label="Snoozed">
          {rows.map((r) => {
            const note = state.controls.snoozeNotes.get(r.ticket);
            return (
              <Item
                key={r.ticket + r.kind}
                size="sm"
                className={rowStyle({ late: false })}
                data-kind={r.kind}
                data-snoozed={r.ticket}
              >
                <ItemMedia className="w-20 justify-start max-md:w-auto">
                  <KindBadge kind={r.kind} />
                </ItemMedia>
                <ItemContent className="min-w-0 gap-0.5">
                  <ItemTitle className="w-full min-w-0 gap-0 truncate text-sm font-normal">
                    <span className="truncate">
                      <span className="font-mono font-semibold">
                        {r.ticket}
                      </span>
                      {r.title ? ` · ${r.title}` : ''}
                    </span>
                  </ItemTitle>
                  {note ? (
                    <ItemDescription
                      className="truncate text-xs text-muted-foreground"
                      role="status"
                    >
                      {note}
                    </ItemDescription>
                  ) : null}
                </ItemContent>
                {m.controls === null ? null : (
                  <ItemActions>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-sm"
                      aria-label={`Wake ${r.ticket}`}
                      disabled={state.controls.snoozing.has(r.ticket)}
                      data-press="wake"
                      onClick={() =>
                        onPress({ kind: 'wake', ticket: r.ticket })
                      }
                    >
                      Wake
                    </Button>
                  </ItemActions>
                )}
              </Item>
            );
          })}
        </Card>
      </CollapsibleContent>
    </Collapsible>
  ) : null;

/** One row of what waits, with its button to settle it and a menu for the rest */
export const NeedsItem = ({
  m,
  state,
  r,
  now,
  late = false,
  threads,
  onPress,
  onCopy,
  onTicket
}: {
  m: Model;
  state: DeskState;
  r: NeedsRow;
  now: Date;
  /** Past the phone's rows: only a desktop shows it */
  late?: boolean;
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
  onCopy: OnCopy;
  onTicket: (id: string) => void;
}) => {
  const { primary, emphasis, menu, note } = rowButtons(
    m,
    state,
    r,
    now.getTime()
  );
  return (
    <Item
      size="sm"
      className={rowStyle({ late, settled: r.settled !== null })}
      data-kind={r.kind}
      data-settled={r.settled !== null ? '' : undefined}
    >
      <ItemMedia className="w-20 justify-start max-md:w-auto">
        <KindBadge kind={r.kind} />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="w-full min-w-0 gap-0 truncate text-sm font-normal">
          <span className="truncate">
            <span className="font-mono font-semibold">{r.ticket}</span>
            {r.title ? ` · ${r.title}` : ''}
          </span>
        </ItemTitle>
        {r.settled !== null ? (
          <ItemDescription className="truncate text-xs" data-settled-line>
            {r.settled}
          </ItemDescription>
        ) : r.sub ? (
          <ItemDescription className="truncate text-xs">
            {r.sub}
          </ItemDescription>
        ) : null}
        {r.gap?.command ? (
          <CopyCommand command={r.gap.command} onCopy={onCopy} />
        ) : null}
        {r.kind === 'cleanup' && r.gap ? (
          <TicketIds tickets={r.gap.tickets} onTicket={onTicket} />
        ) : null}
        {r.before.length ? (
          <div className="grid gap-1 text-xs" data-before>
            <span className="font-medium">Before the merge</span>
            <ul className="grid gap-0.5 break-words text-muted-foreground">
              {r.before.map((b, n) => (
                <li key={n} className="min-w-0">
                  <Inline text={b} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {note ? (
          <ItemDescription
            className="truncate text-xs text-muted-foreground"
            role="status"
          >
            {note}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {r.ageMs === null ? null : (
        // On a phone the title keeps the room
        <span
          className="font-mono text-xs text-muted-foreground max-md:hidden"
          data-age
        >
          {shortAge(r.ageMs / 6e4)}
        </span>
      )}
      <CardChat id={r.ticket} threads={threads} onPress={onPress} />
      {r.settled !== null ? null : (
        <ItemActions className="shrink-0 gap-2">
          <PressButton button={primary} primary={emphasis} onPress={onPress} />
          <RowMenu ticket={r.ticket} menu={menu} onPress={onPress} />
        </ItemActions>
      )}
    </Item>
  );
};
