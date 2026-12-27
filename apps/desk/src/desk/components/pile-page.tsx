import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Trash2 } from 'lucide-react';

import type { DismissPileRow } from '../../supabase';
import type { BatchState } from '../commands';
import { BATCH_MAX, pileNote } from '../view/deck';

import { Nothing } from './states';

// The phone's Dismiss pile page: the tickets set aside with a reason each. Apply asks the scheduler to
// cancel them with the reason as a comment; a ticket it refuses stays on the pile.

export type PileActions = {
  /** Takes a ticket off the pile */
  remove: (ticket: string) => Promise<boolean>;
  /** Sends the first BATCH_MAX tickets of the pile as one command */
  apply: (items: { ticket: string; reason: string }[]) => Promise<boolean>;
};

/** The pile page */
export const PilePage = ({
  pile,
  loaded,
  can,
  batch,
  sending,
  notes,
  actions
}: {
  pile: readonly DismissPileRow[];
  /** The pile has been read */
  loaded: boolean;
  /** The control token is set, so a command can be sent */
  can: boolean;
  /** The newest Dismiss batch command; null when none shows */
  batch: BatchState | null;
  sending: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  actions: PileActions;
}) => {
  const note = pileNote(pile);
  const items = pile
    .slice(0, BATCH_MAX)
    .map(({ ticket, reason }) => ({ ticket, reason }));
  const applying = sending.has('batch');
  const failed = notes.get('batch') ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="pile-page">
      {!loaded ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading…
        </p>
      ) : pile.length === 0 ? (
        <Nothing title="The pile is empty" icon={<Trash2 />}>
          Dismiss a ticket on the Not ready page to set it here.
        </Nothing>
      ) : (
        <>
          {note === null ? null : (
            <p
              className="text-xs wrap-anywhere text-muted-foreground"
              data-testid="pile-note"
            >
              {note.count} of {pile.length} share the reason “{note.reason}”.
            </p>
          )}
          <Button
            type="button"
            variant="destructive"
            className="h-11 w-full"
            disabled={!can || applying || batch?.state === 'pending'}
            onClick={() => void actions.apply(items)}
          >
            Apply · dismiss {items.length}
          </Button>
          {pile.length > BATCH_MAX ? (
            <p className="text-xs text-muted-foreground">
              Apply takes the first {BATCH_MAX}; the rest follow in the next
              batch.
            </p>
          ) : null}
          <Card className="gap-0 py-0">
            {pile.map((p) => (
              <div
                key={p.ticket}
                className="flex min-w-0 items-center gap-2 border-t px-3 py-2 first:border-t-0"
                data-pile={p.ticket}
              >
                <span className="grid min-w-0 flex-1">
                  <span className="font-mono text-xs font-semibold wrap-anywhere">
                    {p.ticket}
                  </span>
                  <span className="text-sm wrap-anywhere">{p.reason}</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!can || sending.has(`pile ${p.ticket}`)}
                  onClick={() => void actions.remove(p.ticket)}
                >
                  Remove
                </Button>
              </div>
            ))}
          </Card>
        </>
      )}
      {batch?.state === 'pending' ? (
        <p className="text-xs text-muted-foreground" role="status" data-batch>
          The dismiss is waiting for the scheduler.
        </p>
      ) : batch?.state === 'refused' ? (
        <p
          role="alert"
          className="text-xs wrap-anywhere text-bad-text"
          data-batch
        >
          {batch.note}
        </p>
      ) : batch?.state === 'applied' ? (
        <p
          className="text-xs wrap-anywhere text-muted-foreground"
          role="status"
          data-batch
        >
          Dismissed. A ticket the scheduler refused stays on the pile
          {batch.note ? `: ${batch.note}` : '.'}
        </p>
      ) : null}
      {failed === null ? null : (
        <p
          role="alert"
          className="text-xs wrap-anywhere text-bad-text"
          data-note
        >
          {failed}
        </p>
      )}
    </div>
  );
};
