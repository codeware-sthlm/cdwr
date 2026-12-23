import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Kbd } from '@codeware/shared/ui/shadcn/components/kbd';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { Model } from '../model';
import type { DeskState } from '../state';
import { type Press, rowButtons } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';

import type { OnCopy } from './copy-command';
import { FocusCard } from './focus-card';
import { keyForPage } from './key-guard';
import { KindBadge } from './needs-you';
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

/** What waits on you one item at a time: the item's card, a progress bar, Previous and Next (or k and j) to step, Enter for its filled button and the next three rows under it; a settled item hands its place to the next, while a press that only asks to confirm or opens a page stays */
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

  // The next three rows, none at the end
  const upNext = current ? rows.slice(index + 1, index + 4) : [];

  const step = (by: 1 | -1) => {
    const to = index + by;
    if (to < 0 || to > rows.length) return false;
    setPlace(placeOf(rows, to));
    return true;
  };
  // Enter presses what the card's filled button would; null at the end or when it can't be pressed
  const primary = current
    ? rowButtons(m, state, current, now.getTime()).primary
    : null;
  const enter = () => {
    if (!primary || primary.disabled) return false;
    onPress(primary.press);
    return true;
  };
  // The listener is bound once and reads the newest step and press
  const stepRef = useRef(step);
  stepRef.current = step;
  const enterRef = useRef(enter);
  enterRef.current = enter;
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
      if (e.key === 'Enter') {
        // A held Enter presses once: its repeats would confirm a merge the first only armed.
        // A focused button or link keeps its own Enter, so nothing is pressed twice
        if (
          e.repeat ||
          (e.target instanceof Element &&
            e.target.closest('button, a, [role=button]'))
        )
          return;
        if (enterRef.current()) e.preventDefault();
        return;
      }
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
      <div className="flex items-center gap-3">
        <span
          className="shrink-0 text-sm text-muted-foreground"
          aria-live="polite"
          data-focus-progress
        >
          {current ? `${index + 1} of ${rows.length}` : null}
        </span>
        <Progress
          className="flex-1"
          value={current ? ((index + 1) / rows.length) * 100 : 100}
          aria-label={
            current ? `${index + 1} of ${rows.length}` : 'All stepped through'
          }
        />
        <span className="shrink-0 text-xs text-muted-foreground max-md:hidden">
          <Kbd>K</Kbd> previous · <Kbd>J</Kbd> next
        </span>
      </div>
      <Card
        className="gap-0 py-0 ring-border"
        aria-label="Needs you item"
        data-focus-item={current?.ticket}
      >
        {current ? (
          <FocusCard
            m={m}
            state={state}
            r={current}
            now={now}
            onPress={onPress}
            onCopy={onCopy}
            onTicket={onTicket}
            onPrevious={index === 0 ? null : () => step(-1)}
            onNext={() => step(1)}
          />
        ) : (
          <>
            {/* Stepping past the last row is not settling it: those rows still wait */}
            <Nothing
              title={`That was the last of ${rows.length}`}
              icon={<Inbox />}
              action={
                <Button type="button" variant="link" size="sm" onClick={onList}>
                  Back to the list
                </Button>
              }
            />
            <div className="flex justify-between border-t px-4 py-3">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Previous item"
                onClick={() => step(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Next item"
                disabled
              >
                <ChevronRight />
              </Button>
            </div>
          </>
        )}
      </Card>
      {upNext.length ? (
        <section className="grid gap-1" aria-label="Up next" data-up-next>
          <h3 className="text-xs font-medium text-muted-foreground">Up next</h3>
          <ul className="grid gap-1">
            {upNext.map((r, n) => (
              <li key={keyOf(r)}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={() => setPlace(placeOf(rows, index + 1 + n))}
                >
                  <KindBadge kind={r.kind} />
                  <span className="shrink-0 font-mono font-semibold">
                    {r.ticket}
                  </span>
                  <span className="min-w-0 truncate text-muted-foreground">
                    {r.title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
};
