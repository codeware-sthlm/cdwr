import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Kbd } from '@codeware/shared/ui/shadcn/components/kbd';
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { Model } from '../model';
import type { DeskState } from '../state';
import type { Press } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';

import type { OnCopy } from './copy-command';
import { keyForPage } from './key-guard';
import { NeedsItem } from './needs-you';
import { Nothing } from './states';

const keyOf = (r: NeedsRow): string => r.ticket + r.kind;

/** The item on show, null past the last row, and the keys after it, the first of which takes its place when it leaves */
type Place = { key: string | null; after: readonly string[] };

/** The place of the row at an index; past the last row is the end */
const placeOf = (rows: readonly NeedsRow[], index: number): Place => {
  const r = rows[index];
  return r
    ? { key: keyOf(r), after: rows.slice(index + 1).map(keyOf) }
    : { key: null, after: [] };
};

/** Where a place is in the rows now: its own row, else the first row after it that is still there, else the end */
const indexOf = (rows: readonly NeedsRow[], place: Place): number => {
  const keys = rows.map(keyOf);
  for (const key of place.key === null ? [] : [place.key, ...place.after]) {
    const n = keys.indexOf(key);
    if (n >= 0) return n;
  }
  return rows.length;
};

const samePlace = (a: Place, b: Place): boolean =>
  a.key === b.key && a.after.join('\n') === b.after.join('\n');

/** At 1280 and up the pane sits beside the list; below it the pane hides the list */
const paneBeside = (): boolean =>
  window.matchMedia('(min-width: 1280px)').matches;

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  /** The rows to step through, the awake ones the filters let by; never empty */
  rows: readonly NeedsRow[];
  onPress: (press: Press) => void;
  /** Copies a gap's fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
  /** Opens the pane of a ticket */
  onTicket: (id: string) => void;
  /** Goes back to the table */
  onList: () => void;
};

/** What waits on you one item at a time: the item in full, Previous and Next (or k and j) to step; a settled item hands its place to the next, while a press that only asks to confirm or opens a page stays */
export const NeedsFocus = ({
  m,
  state,
  now,
  rows,
  onPress,
  onCopy,
  onTicket,
  onList
}: Props) => {
  // Opens on the ticket picked in the list, else the first row
  const [place, setPlace] = useState<Place>(() =>
    placeOf(
      rows,
      Math.max(
        0,
        rows.findIndex((r) => r.ticket === state.ui.queueTicket)
      )
    )
  );
  const index = indexOf(rows, place);
  const current = rows[index];
  const synced = placeOf(rows, index);
  if (!samePlace(synced, place)) setPlace(synced);

  const step = (by: 1 | -1) => {
    const to = index + by;
    if (to < 0 || to > rows.length) return false;
    setPlace(placeOf(rows, to));
    return true;
  };
  // The listener is bound once and reads the newest step
  const stepRef = useRef(step);
  stepRef.current = step;
  const hiddenRef = useRef(false);
  hiddenRef.current = state.ui.queueTicket !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      if (!keyForPage(e.target)) return;
      // The pane keeps its keys, and a deck the pane hides takes none
      if (e.target instanceof Element && e.target.closest('aside')) return;
      if (hiddenRef.current && !paneBeside()) return;
      // Caps Lock sends J and K
      const key = e.key.toLowerCase();
      const by = key === 'j' ? 1 : key === 'k' ? -1 : 0;
      if (by && stepRef.current(by)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex flex-col gap-3" data-needs-focus>
      <div className="flex items-center gap-2">
        <span
          className="text-sm text-muted-foreground"
          aria-live="polite"
          data-focus-progress
        >
          {current ? `${index + 1} of ${rows.length}` : null}
        </span>
        <span className="ml-auto text-xs text-muted-foreground max-md:hidden">
          <Kbd>K</Kbd> previous · <Kbd>J</Kbd> next
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Previous item"
          disabled={index === 0}
          onClick={() => step(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Next item"
          disabled={!current}
          onClick={() => step(1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <Card
        className="gap-0 py-0 ring-border"
        aria-label="Needs you item"
        data-focus-item={current?.ticket}
      >
        {current ? (
          <NeedsItem
            m={m}
            state={state}
            r={current}
            now={now}
            full
            onPress={onPress}
            onCopy={onCopy}
            onTicket={onTicket}
          />
        ) : (
          // Stepping past the last row is not settling it: those rows still wait
          <Nothing
            title={`That was the last of ${rows.length}`}
            icon={<Inbox />}
            action={
              <Button type="button" variant="link" size="sm" onClick={onList}>
                Back to the list
              </Button>
            }
          />
        )}
      </Card>
    </div>
  );
};
