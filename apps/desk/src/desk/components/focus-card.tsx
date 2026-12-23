import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Kbd } from '@codeware/shared/ui/shadcn/components/kbd';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import type { Model } from '../model';
import type { DeskState } from '../state';
import type { WatchEntry } from '../types';
import { type MenuItem, type Press, rowButtons } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';
import { prStands } from '../view/pane';

import { CopyCommand, type OnCopy, TicketIds } from './copy-command';
import { Inline } from './links';
import { KindBadge } from './needs-you';
import { PressButton, RowMenu } from './row-actions';
import { textTone } from './status-badge';

/** The watch's entry for the row's open PR; the watch is keyed by ticket and can still hold an older or a merged PR's */
const entryOf = (m: Model, r: NeedsRow): WatchEntry | null => {
  const entry = m.watch.get(r.ticket)?.entry;
  if (!entry || entry.state === 'merged' || entry.state === 'closed')
    return null;
  return r.pr === null || String(entry.pr) === String(r.pr) ? entry : null;
};

/** The menu's first item as a button of its own (Open PR on a review row), unless it is one the menu sets apart, such as Snooze; the rest stay in the menu, never opening on a separator */
const splitMenu = (
  menu: readonly MenuItem[]
): { secondary: MenuItem | null; rest: MenuItem[] } => {
  const [first, ...others] = menu;
  const rest = first && !first.separated ? others : [...menu];
  return {
    secondary: first && !first.separated ? first : null,
    rest: rest.map((i, n) => (n === 0 ? { ...i, separated: false } : i))
  };
};

type Props = {
  m: Model;
  state: DeskState;
  r: NeedsRow;
  now: Date;
  onPress: (press: Press) => void;
  onCopy: OnCopy;
  onTicket: (id: string) => void;
  /** Steps the deck back; null on the first row */
  onPrevious: (() => void) | null;
  onNext: () => void;
};

/** The Focus deck's card of one waiting item: its kind, ticket and age, the title in full, the PR line, what is due before the merge, and the buttons along the bottom with Previous and Next at the ends */
export const FocusCard = ({
  m,
  state,
  r,
  now,
  onPress,
  onCopy,
  onTicket,
  onPrevious,
  onNext
}: Props) => {
  const { primary, emphasis, menu, note } = rowButtons(
    m,
    state,
    r,
    now.getTime()
  );
  const { secondary, rest } = splitMenu(menu);
  const entry = entryOf(m, r);
  return (
    <div className="flex flex-col" data-kind={r.kind}>
      <div className="grid gap-3 p-4">
        <div className="flex items-center gap-2">
          <KindBadge kind={r.kind} />
          <span className="font-mono text-sm font-semibold">{r.ticket}</span>
          {r.ageMs === null ? null : (
            <span
              className="ml-auto font-mono text-xs text-muted-foreground"
              data-age
            >
              waiting {shortAge(r.ageMs / 6e4)}
            </span>
          )}
        </div>
        {r.title ? (
          <h3 className="text-lg font-semibold break-words" data-focus-title>
            {r.title}
          </h3>
        ) : null}
        {entry ? (
          <p
            className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"
            data-focus-pr
          >
            <span className="font-mono text-foreground">PR #{entry.pr}</span>
            {prStands(entry).map((s) => (
              <span key={s.label} className={textTone({ tone: s.tone })}>
                {s.label} {s.value}
              </span>
            ))}
          </p>
        ) : r.sub ? (
          <p className="text-xs break-words text-muted-foreground">{r.sub}</p>
        ) : null}
        {r.gap?.command ? (
          <CopyCommand command={r.gap.command} onCopy={onCopy} />
        ) : null}
        {r.kind === 'cleanup' && r.gap ? (
          <TicketIds tickets={r.gap.tickets} onTicket={onTicket} />
        ) : null}
        {r.before.length ? (
          <div
            className="grid gap-1 rounded-md border bg-muted/40 p-3 text-xs"
            data-before
          >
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
          <p
            className="text-xs break-words text-muted-foreground"
            role="status"
          >
            {note}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Previous item"
          disabled={onPrevious === null}
          onClick={() => onPrevious?.()}
        >
          <ChevronLeft />
        </Button>
        {secondary ? (
          <PressButton button={secondary} primary={false} onPress={onPress} />
        ) : null}
        <RowMenu ticket={r.ticket} menu={rest} onPress={onPress} />
        <span className="ml-auto" />
        <PressButton
          button={primary}
          primary={emphasis}
          onPress={onPress}
          hint={
            <Kbd className="max-md:hidden" aria-hidden="true">
              ↵
            </Kbd>
          }
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Next item"
          onClick={onNext}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
};
