import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card, CardContent } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { MessageCircle } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';

import type { ChatThreadRow } from '../../supabase';
import { NONE, plural } from '../format';
import type { Model, SentryRow } from '../model';
import type { DeskState } from '../state';
import type { Press, RowButton } from '../view/needs-buttons';
import {
  SENTRY_REASONS,
  type SentryButtons,
  type SentryColumn,
  sentryAsk,
  sentryAskId,
  sentryButtons,
  sentryColumn,
  sentryWake,
  sentryWhat
} from '../view/sentry';

import { PaneList, PaneRow } from './detail-pane';
import { ReasonPills } from './reason-pills';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

// The open `sentry` tickets with the triage run's verdict, each with what is left to do. None of it counts as waiting on you

const COLUMNS: readonly {
  column: SentryColumn;
  title: string;
  empty: string;
}[] = [
  { column: 'bug', title: 'Bug', empty: 'No bugs' },
  { column: 'transient', title: 'Transient', empty: 'Nothing transient' },
  { column: 'noise', title: 'Noise', empty: 'No noise' }
];

/** An external link on a card: small, muted and underlined, opening in a new tab */
const CardLink = ({
  href,
  children
}: {
  href: string;
  children: ReactNode;
}) => (
  <a
    className="text-xs text-muted-foreground underline hover:text-foreground"
    href={href}
    target="_blank"
    rel="noopener noreferrer"
  >
    {children}
  </a>
);

/** One card per ticket: where it fails, what to do, the links to the ticket and to Sentry, its decision buttons and Ask with its thread count; a click on the card opens its pane, a click on a link or a button does not */
const TicketCard = ({
  r,
  selected,
  onSelect,
  threads,
  buttons,
  wake,
  onPress
}: {
  r: SentryRow;
  selected: boolean;
  onSelect: (ticket: string) => void;
  threads: readonly ChatThreadRow[];
  buttons: SentryButtons;
  /** The Wake button of a snoozed card, which stands in for the decision buttons */
  wake: RowButton | null;
  onPress: (press: Press) => void;
}) => {
  const ask = sentryAsk(r, threads);
  const [picking, setPicking] = useState(false);
  const { fix, snooze, dismiss } = buttons;
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.id);
    }
  };
  // Not read: still being read, or the read failed; the to-do line says which
  const badge =
    r.verdict === 'unread' ? 'unread' : r.verdict === null ? 'not read' : null;
  return (
    <Card
      id={`sentry-row-${r.id}`}
      // A group, not a button: the card holds links, and a button may not
      role="group"
      aria-label={r.shortId ? `${r.id} ${r.shortId}` : r.id}
      tabIndex={0}
      className={cn(
        'cursor-pointer gap-0 py-3 ring-border',
        selected ? 'bg-muted' : 'hover:bg-muted/50'
      )}
      data-ticket={r.id}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        // A link on the card goes where it points, and Ask opens the chat
        if (e.target instanceof Element && e.target.closest('a, button'))
          return;
        onSelect(r.id);
      }}
      onKeyDown={key}
    >
      <CardContent className="flex flex-col gap-2 px-3">
        <div className="flex items-center justify-between gap-2">
          <span className="short-id font-mono text-xs font-semibold">
            {r.shortId ?? NONE}
          </span>
          {badge ? (
            <StatusBadge tone={badge === 'unread' ? 'warn' : 'muted'}>
              <span className="badge">{badge}</span>
            </StatusBadge>
          ) : null}
          {buttons.badge ? (
            <StatusBadge tone="info">
              <span className="queued">{buttons.badge}</span>
            </StatusBadge>
          ) : null}
        </div>
        {/* What fails, from the title without its short id */}
        <div className="what line-clamp-3 text-sm wrap-anywhere">
          {sentryWhat(r)}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="tenant">{r.tenant ?? NONE}</span>
          <span className="release font-mono wrap-anywhere">
            {r.release ?? NONE}
          </span>
        </div>
        <div className="todo text-xs text-muted-foreground">{r.todo}</div>
        {wake ? (
          <div className="decisions flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="wake"
              disabled={wake.disabled}
              onClick={() => onPress(wake.press)}
            >
              {wake.label}
            </Button>
          </div>
        ) : fix || snooze || dismiss ? (
          <div className="decisions flex flex-wrap items-center gap-2">
            {fix ? (
              <Button
                type="button"
                size="sm"
                className="fix"
                disabled={fix.disabled}
                onClick={() => onPress(fix.press)}
              >
                {fix.label}
              </Button>
            ) : null}
            {snooze ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="snooze"
                disabled={snooze.disabled}
                title={snooze.title}
                onClick={() => onPress(snooze.press)}
              >
                {snooze.label}
              </Button>
            ) : null}
            {dismiss ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="dismiss"
                aria-expanded={picking}
                disabled={dismiss.disabled}
                onClick={() => setPicking(!picking)}
              >
                {dismiss.label}
              </Button>
            ) : null}
          </div>
        ) : null}
        {dismiss && picking && !dismiss.disabled && !wake ? (
          <div className="reasons flex flex-wrap items-center gap-1.5">
            <ReasonPills
              lead="Dismiss, because"
              words={SENTRY_REASONS}
              disabled={false}
              onPick={(reason) => {
                setPicking(false);
                onPress(dismiss.press(reason));
              }}
            />
          </div>
        ) : null}
        {buttons.note ? (
          <div className="note text-xs text-muted-foreground">
            {buttons.note}
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <CardLink href={r.url}>{r.id}</CardLink>
          {r.sentryUrl ? <CardLink href={r.sentryUrl}>Sentry</CardLink> : null}
          {ask.count ? (
            <span className="threads text-xs text-muted-foreground">
              {plural(ask.count, 'thread', 'threads')}
            </span>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ask ml-auto"
            aria-label={`Ask about ${sentryAskId(r)}`}
            onClick={() => onPress(ask.press)}
          >
            <MessageCircle />
            Ask
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

/** The Sentry page: a board with a column per verdict and the pane of the selected ticket beside it, or an empty state while none is open */
export const SentryPage = ({
  m,
  state,
  now,
  selected,
  onSelect,
  pane,
  threads,
  onPress
}: {
  m: Model;
  /** The viewer's side of the controls, for the buttons' states */
  state: DeskState;
  /** The time the model was built at, in ms */
  now: number;
  selected: string | null;
  onSelect: (ticket: string) => void;
  /** The pane of the selected ticket; drawn beside the board, or instead of it on a narrow screen */
  pane: ReactNode | null;
  /** The chat's threads, for each card's count and its Ask; empty while unread */
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
}) => {
  // Noise is folded until it is toggled or a noise ticket is selected, also one whose verdict reads later. It stays open when
  // that pane closes, so the card the pane hands focus back to is there
  const [noiseOpen, setNoiseOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const noiseSelected = m.sentry.some(
    (r) => r.id === selected && r.verdict === 'noise'
  )
    ? selected
    : null;
  if (noiseSelected !== openedFor) {
    setOpenedFor(noiseSelected);
    if (noiseSelected) setNoiseOpen(true);
  }
  // Snoozed cards are folded the same way, a fold to a column
  const [snoozedOpen, setSnoozedOpen] = useState<readonly SentryColumn[]>([]);
  const [snoozedOpenedFor, setSnoozedOpenedFor] = useState<string | null>(null);
  const snoozedPick = m.sentry.find((r) => r.id === selected && r.snoozed);
  const snoozedSelected = snoozedPick?.id ?? null;
  const snoozedColumn = snoozedPick ? sentryColumn(snoozedPick.verdict) : null;
  if (snoozedSelected !== snoozedOpenedFor) {
    setSnoozedOpenedFor(snoozedSelected);
    if (snoozedColumn)
      setSnoozedOpen((o) =>
        o.includes(snoozedColumn) ? o : [...o, snoozedColumn]
      );
  }
  const card = (r: SentryRow) => (
    <li key={r.id}>
      <TicketCard
        r={r}
        selected={selected === r.id}
        onSelect={onSelect}
        threads={threads}
        buttons={sentryButtons(r, m, state, now)}
        wake={r.snoozed ? sentryWake(r, m, state) : null}
        onPress={onPress}
      />
    </li>
  );
  if (!m.sentry.length)
    return (
      <Card className="gap-0 py-0 ring-border">
        {m.runs ? (
          <Nothing title="No Sentry tickets">
            The triage run opens one for each new production issue.
          </Nothing>
        ) : (
          <Loading />
        )}
      </Card>
    );
  const open = selected !== null && pane !== null;
  return (
    <PaneRow>
      <PaneList className={cn('gap-3', open && 'max-xl:hidden')}>
        {/* Stacked on a narrow list, side by side once it is wide enough for three cards */}
        <div
          role="region"
          aria-label="Sentry tickets"
          className="grid items-start gap-3 @3xl:grid-cols-3"
          data-board
        >
          {COLUMNS.map(({ column, title, empty }) => {
            const inColumn = m.sentry.filter(
              (r) => sentryColumn(r.verdict) === column
            );
            const rows = inColumn.filter((r) => !r.snoozed);
            const snoozed = inColumn.filter((r) => r.snoozed);
            const snoozedHere = snoozedColumn === column;
            const snoozedShown = snoozedOpen.includes(column) || snoozedHere;
            const folded =
              column === 'noise' &&
              !noiseOpen &&
              noiseSelected === null &&
              rows.length > 0;
            return (
              <section
                key={column}
                aria-label={title}
                data-column={column}
                className="flex min-w-0 flex-col gap-2 rounded-lg bg-muted/40 p-2"
              >
                <h3 className="flex items-center gap-2 px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {title}
                  <Badge variant="muted" className="font-mono">
                    {rows.length}
                  </Badge>
                </h3>
                {column === 'noise' && rows.length > 0 ? (
                  <button
                    type="button"
                    aria-expanded={!folded}
                    // The selected card stays in view, for its pane to hand focus back to
                    disabled={noiseSelected !== null}
                    className="rounded-md px-1 py-1 text-left text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => setNoiseOpen(folded)}
                  >
                    {rows.length} to resolve in Sentry
                  </button>
                ) : null}
                {!rows.length ? (
                  <p className="px-1 py-4 text-sm text-muted-foreground">
                    {empty}
                  </p>
                ) : folded ? null : (
                  <ul className="flex flex-col gap-2">{rows.map(card)}</ul>
                )}
                {snoozed.length > 0 ? (
                  <>
                    <button
                      type="button"
                      aria-expanded={snoozedShown}
                      className="snoozed-fold rounded-md px-1 py-1 text-left text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      disabled={snoozedHere}
                      onClick={() =>
                        setSnoozedOpen((o) =>
                          o.includes(column)
                            ? o.filter((c) => c !== column)
                            : [...o, column]
                        )
                      }
                    >
                      {snoozed.length} snoozed until it recurs
                    </button>
                    {snoozedShown ? (
                      <ul className="flex flex-col gap-2">
                        {snoozed.map(card)}
                      </ul>
                    ) : null}
                  </>
                ) : null}
              </section>
            );
          })}
        </div>
      </PaneList>
      {open ? pane : null}
    </PaneRow>
  );
};
