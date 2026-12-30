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
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { ChevronRight } from 'lucide-react';

import type { Model } from '../model';
import type { DeskState } from '../state';
import type { Press } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';
import { NEEDS_KIND_TEXT } from '../view/queue';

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

const rowStyle = cva('rounded-none border-0 border-t px-4 py-2.5');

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
                className={rowStyle()}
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
