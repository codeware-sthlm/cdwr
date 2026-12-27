import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

import type { Page } from '../view/nav';
import type {
  PhoneHome,
  PhoneItem,
  PhoneProgress,
  PhoneTile
} from '../view/phone';
import type { StatusTone } from '../view/queue';

import { useItemHighlight } from './item-highlight';
import { PhoneActionButton, type PhoneActions } from './phone-action';
import { toneDot } from './status-badge';
import { AgentLine, ageOf } from './waiting-page';

// The phone's Home screen: four tiles, then rows of what waits, what the agent works on and the
// platform. A waiting row carries enough to act on, its action included; the others take two lines.

/** The page a tile opens */
const TILE_PAGE: Record<PhoneTile['id'], Page> = {
  waiting: 'waiting',
  'not-ready': 'not-ready',
  failing: 'platform',
  progress: 'progress'
};

const TILE_TONE: Record<PhoneTile['tone'], string> = {
  warn: 'text-warn-text',
  bad: 'text-bad-text',
  plain: 'text-foreground'
};

/** A row of two lines: the state and its age, then the title cut to fit */
const Row = ({
  tone,
  head,
  title,
  onClick,
  testid,
  ticket,
  lit
}: {
  tone: StatusTone;
  head: string;
  title: string;
  onClick: () => void;
  testid: string;
  /** The ticket the row is about, so a link can find it */
  ticket?: string;
  /** A link asked for this row: it shows a ring and fades */
  lit?: boolean;
}) => (
  <button
    type="button"
    className={cn(
      'flex w-full min-w-0 items-center gap-2 border-t px-3 py-2 text-left transition-colors duration-700 first:border-t-0',
      lit ? 'bg-accent ring-1 ring-ring ring-inset' : 'bg-transparent'
    )}
    data-testid={testid}
    data-ticket={ticket}
    data-lit={lit ? 'true' : undefined}
    onClick={onClick}
  >
    <span className={toneDot({ tone })} aria-hidden="true" />
    <span className="grid min-w-0 flex-1">
      <span className="truncate text-xs text-muted-foreground">{head}</span>
      <span className="truncate text-sm">{title}</span>
    </span>
    <ChevronRight
      className="size-4 flex-none text-muted-foreground"
      aria-hidden="true"
    />
  </button>
);

const Section = ({
  title,
  count,
  children
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) => (
  <section className="grid min-w-0 gap-2" aria-label={title}>
    <div className="flex items-baseline gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {count === undefined ? null : (
        <span className="font-mono text-xs text-muted-foreground">{count}</span>
      )}
    </div>
    {children}
  </section>
);

/**
 * A waiting item, enough to decide from: the id (and PR), state and age, the title, what it waits
 * on, then the card's own action. A tap on the text opens the item on Waiting on me; the action
 * sits outside that button, so pressing it never navigates.
 */
const WaitRow = ({
  item,
  lit,
  onOpen,
  ...actions
}: {
  item: PhoneItem;
  /** A link asked for this row: it shows a ring and fades */
  lit: boolean;
  onOpen: () => void;
} & PhoneActions) => (
  <div
    className={cn(
      'grid min-w-0 gap-1 border-t px-3 py-2.5 transition-colors duration-700 first:border-t-0',
      lit ? 'bg-accent ring-1 ring-ring ring-inset' : 'bg-transparent'
    )}
    data-testid="home-wait"
    data-ticket={item.id}
    data-lit={lit ? 'true' : undefined}
  >
    <button
      type="button"
      className="flex w-full min-w-0 items-start gap-2 text-left"
      data-open
      onClick={onOpen}
    >
      <span
        className={cn(toneDot({ tone: item.tone }), 'mt-1.5')}
        aria-hidden="true"
      />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="font-mono font-semibold text-foreground" data-id>
            {item.id}
          </span>
          {item.pr !== null ? (
            <span className="font-mono" data-pr>
              #{item.pr}
            </span>
          ) : null}
          <span className="truncate">· {item.state}</span>
          <span className="ml-auto flex-none font-mono">{ageOf(item)}</span>
        </span>
        <span className="truncate text-sm">{item.title}</span>
        <span className="truncate text-xs text-muted-foreground" data-why>
          <span className="font-medium text-foreground">{item.kind}</span>
          {item.why ? ` · ${item.why}` : ''}
        </span>
      </span>
      <ChevronRight
        className="mt-1 size-4 flex-none text-muted-foreground"
        aria-hidden="true"
      />
    </button>
    <div className="min-w-0 pt-1 pl-4">
      <PhoneActionButton action={item.action} {...actions} />
    </div>
  </div>
);

const progressHead = (p: PhoneProgress): string =>
  [
    p.steps > 0
      ? `Step ${Math.min(p.done + 1, p.steps)} of ${p.steps}`
      : 'Working',
    p.ci === null ? '' : `CI ${p.ci}`
  ]
    .filter(Boolean)
    .join(' · ');

const CI_TONE: Record<NonNullable<PhoneProgress['ci']>, StatusTone> = {
  green: 'ok',
  running: 'info',
  failing: 'bad'
};

/** The Home screen */
export const HomePage = ({
  home,
  loaded,
  item = null,
  onWaitingItem,
  onProgress,
  ...actions
}: {
  home: PhoneHome;
  /** The queue has been read */
  loaded: boolean;
  /** The ticket a link (`#/home?item=COD-12`) asked for: scrolled to and lit for a moment */
  item?: { id: string; seq: number } | null;
  /** A tap on a waiting row: Waiting on me opens at that item; without it, at its top */
  onWaitingItem?: (ticket: string) => void;
  /** Opens the In progress page on a ticket, `#/progress?item=COD-12`; without it a progress row opens the page alone */
  onProgress?: (ticket: string) => void;
} & PhoneActions) => {
  const { onPage } = actions;
  const root = useRef<HTMLDivElement>(null);
  const lit = useItemHighlight(root, item, loaded);
  return (
    <div
      ref={root}
      className="flex min-w-0 flex-col gap-4"
      data-testid="home-page"
    >
      <div className="grid grid-cols-4 gap-2">
        {home.tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            className="min-w-0 text-left"
            data-testid={`tile-${t.id}`}
            onClick={() => onPage(TILE_PAGE[t.id])}
          >
            <Card className="gap-0.5 px-2.5 py-2">
              <span
                className={cn(
                  'font-mono text-xl font-semibold',
                  TILE_TONE[t.tone]
                )}
              >
                {loaded ? t.count : '–'}
              </span>
              <span className="truncate text-xs leading-tight text-muted-foreground">
                {t.label}
              </span>
            </Card>
          </button>
        ))}
      </div>
      <Section title="Waiting" count={loaded ? home.tiles[0].count : undefined}>
        <Card className="gap-0 py-0">
          {home.rows.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {loaded ? 'Nothing waits on you' : 'Loading…'}
            </p>
          ) : (
            home.rows.map((i) => (
              <WaitRow
                key={i.key}
                item={i}
                lit={lit === i.id}
                onOpen={() =>
                  onWaitingItem ? onWaitingItem(i.id) : onPage('waiting')
                }
                {...actions}
              />
            ))
          )}
          {home.more > 0 ? (
            <button
              type="button"
              className="flex h-9 w-full items-center justify-center border-t text-xs text-muted-foreground"
              onClick={() => onPage('waiting')}
            >
              + {home.more} more · open all
            </button>
          ) : null}
        </Card>
        <AgentLine agent={home.agent} />
      </Section>
      {home.progress.length ? (
        <Section title="Ticket progress" count={home.progress.length}>
          <Card className="gap-0 py-0">
            {home.progress.map((p) => (
              <Row
                key={p.ticket}
                tone={p.ci === null ? 'muted' : CI_TONE[p.ci]}
                head={progressHead(p)}
                title={`${p.ticket} ${p.next || p.title}`}
                testid="home-progress"
                ticket={p.ticket}
                lit={lit === p.ticket}
                onClick={() =>
                  onProgress ? onProgress(p.ticket) : onPage('progress')
                }
              />
            ))}
          </Card>
        </Section>
      ) : null}
      <Section title="Platform">
        <Card className="gap-0 py-0">
          <Row
            tone={home.platform.tone}
            head={home.platform.detail ?? 'Sites'}
            title={home.platform.text}
            testid="home-platform"
            onClick={() => onPage('platform')}
          />
        </Card>
      </Section>
    </div>
  );
};
