import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';

import type { DismissedGap } from '../gaps';
import type { Press } from '../view/needs-buttons';
import type { GapRow } from '../view/pane';
import { NOTE_MAX } from '../view/review';

import { CopyCommand, type OnCopy } from './copy-command';

// A gap the audit reports can be dismissed until it closes; the dismissed ones sit in a fold beneath the open ones

type Ctx = {
  /** The desk holds a control token, so a dismissal can be sent */
  can: boolean;
  /** Gap ids whose request is in flight */
  busy: ReadonlySet<string>;
  /** Gap id -> why its last request did not go through */
  notes: ReadonlyMap<string, string>;
  onPress: (press: Press) => void;
};

/** One open gap: its kind and text, and Dismiss with an optional one-line reason */
const OpenGap = ({
  g,
  ctx,
  onCopy
}: {
  g: GapRow;
  ctx: Ctx;
  onCopy: OnCopy;
}) => {
  const [text, setText] = useState('');
  const note = ctx.notes.get(g.id);
  return (
    <div
      className="col-span-3 grid min-w-0 grid-cols-subgrid gap-y-1.5"
      data-gap-row={g.id}
    >
      <dt className="text-muted-foreground">{g.kind}</dt>
      <dd className="col-span-2 min-w-0">{g.text}</dd>
      {g.command ? (
        <div className="col-span-3">
          <CopyCommand command={g.command} onCopy={onCopy} />
        </div>
      ) : null}
      {ctx.can ? (
        <div className="col-span-3 flex flex-wrap items-center gap-2">
          <Input
            type="text"
            className="h-8 min-w-0 flex-1 text-base md:h-7 md:text-xs"
            aria-label={`Note for dismissing ${g.id}`}
            placeholder="Why (optional)"
            maxLength={NOTE_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-dismiss-gap={g.id}
            disabled={ctx.busy.has(g.id)}
            onClick={() =>
              ctx.onPress({ kind: 'gap-dismiss', gap: g.id, note: text })
            }
          >
            Dismiss
          </Button>
          {note ? (
            <span className="text-xs text-muted-foreground" role="status">
              {note}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

/** The open gaps of a ticket, each with Dismiss */
export const OpenGaps = ({
  rows,
  onCopy,
  ...ctx
}: Ctx & { rows: readonly GapRow[]; onCopy: OnCopy }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-3 text-xs">
    {rows.map((g) => (
      <OpenGap key={g.id} g={g} ctx={ctx} onCopy={onCopy} />
    ))}
  </dl>
);

/** A collapsed "Dismissed (n)" list, each gap with its note and Restore; nothing without a dismissed gap */
export const DismissedGaps = ({
  rows,
  ...ctx
}: Ctx & { rows: readonly DismissedGap[] }) => {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-dismissed-gaps>
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
        >
          <ChevronRight
            className={cn('transition-transform', open && 'rotate-90')}
          />
          Dismissed ({rows.length})
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="grid gap-2 pt-1 text-xs">
          {rows.map(({ gap, note }) => {
            const refused = ctx.notes.get(gap.id);
            return (
              <li
                key={gap.id}
                className="grid min-w-0 gap-1"
                data-dismissed-gap={gap.id}
              >
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-mono font-semibold">{gap.ticket}</span>
                  <span className="text-muted-foreground">{gap.kind}</span>
                  <span>{gap.what}</span>
                </span>
                {note ? (
                  <span className="text-muted-foreground">{note}</span>
                ) : null}
                {ctx.can ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-restore-gap={gap.id}
                      disabled={ctx.busy.has(gap.id)}
                      onClick={() =>
                        ctx.onPress({ kind: 'gap-restore', gap: gap.id })
                      }
                    >
                      Restore
                    </Button>
                    {refused ? (
                      <span className="text-muted-foreground" role="status">
                        {refused}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
};
