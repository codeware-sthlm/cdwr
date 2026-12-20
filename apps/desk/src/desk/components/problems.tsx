import {
  AlertAction,
  AlertDescription,
  AlertTitle,
  Alert as UiAlert
} from '@codeware/shared/ui/shadcn/components/alert';
import {
  Button,
  buttonVariants
} from '@codeware/shared/ui/shadcn/components/button';
import { Card as UiCard } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { cn } from '@codeware/shared/util/ui';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { type ReactNode, type RefObject, useRef, useState } from 'react';

import { QUEUE_WRITER_MIN } from '../constants';
import { elapsed, hhmm, hhmmss, plural } from '../format';
import {
  type Problem,
  type ProblemKey,
  frozenAt,
  ofKind,
  problemId,
  problemKey,
  writerList
} from '../live';
import type { Model } from '../model';

import { CmdButton, ControlStatus } from './controls';
import { IdLink } from './links';
import { StatusBadge } from './status-badge';

// The "something is wrong" state: the alert band, one card per problem, and the card that replaces
// the session's when its state is unknown. A card shows its short text and folds the long one away.

/** What the alert's link and the cards' buttons do */
export type ProblemActions = {
  /** Scrolls to the problems, back on the desk when another view shows */
  seeProblems: () => void;
  reconnect: () => void;
  reload: () => void;
  /** Copies the raw row's text, or selects it when the clipboard is blocked */
  copyRow: (raw: HTMLElement) => void;
  health: () => void;
  /** Asks to confirm, then marks the open run abandoned */
  abandon: () => void;
};

const Both = ({ long, short }: { long: ReactNode; short: ReactNode }) => (
  <>
    <span className="long max-md:hidden">{long}</span>
    <span className="short md:hidden">{short}</span>
  </>
);

/** The timers in the cards: what each counts from its time */
export type TickFormat = 'for' | 'quiet' | 'next';

/** The text of one timer at `now`; empty once a countdown has run out */
export const tickText = (fmt: TickFormat, from: number, now: Date): string => {
  const ms = now.getTime() - from;
  switch (fmt) {
    case 'for':
      return `for ${elapsed(ms)}`;
    case 'quiet':
      return `no heartbeat for ${Math.round(ms / 6e4)} m`;
    case 'next':
      return ms < 0 ? `next refresh in ${Math.ceil(-ms / 1000)} s` : '';
    default: {
      const unreachable: never = fmt;
      return unreachable;
    }
  }
};

/** A timer; the page renders every second while problems show, so only its text moves */
export const Tick = ({
  fmt,
  from,
  now
}: {
  fmt: TickFormat;
  from: number;
  now: Date;
}) => {
  const text = tickText(fmt, from, now);
  return (
    <>
      {/* The separator shows only while the countdown has text */}
      {fmt === 'next' && text ? <span aria-hidden="true"> · </span> : null}
      <span className={fmt === 'next' ? 'tick next' : 'tick'}>{text}</span>
    </>
  );
};

export const Alert = ({
  m,
  onSeeProblems
}: {
  m: Model;
  onSeeProblems: () => void;
}) => {
  if (!m.problems.length) return null;
  const frozen = frozenAt(m.problems);
  const down = ofKind(m.problems, 'connection')[0];
  const link = down
    ? down.retries > 0
      ? ` · channel dropped ${down.retries}×`
      : ' · not connected'
    : '';
  const count = plural(m.problems.length, 'problem', 'problems');
  const checks = plural(ofKind(m.problems, 'check').length, 'check', 'checks');
  // Failing checks alone leave the numbers standing
  const vouch = m.problems.every((p) => p.kind === 'check')
    ? 'a health check is failing'
    : "the desk can't vouch for what it shows";
  const dropped = down && down.retries > 0 ? link : '';
  const writers = ofKind(m.problems, 'data').filter(
    (p) => p.reason === 'writers'
  );
  const onlyWriters = writers.length === m.problems.length;
  const title = onlyWriters
    ? `${count} — another host publishes the queue`
    : `${count} — ${vouch}`;
  const sub =
    frozen !== null ? (
      <Both
        long={`numbers frozen at ${hhmm(frozen)}${link}`}
        short={`Numbers are frozen at ${hhmm(frozen)}. Nothing below is assumed to be running.`}
      />
    ) : down ? (
      <Both
        long={`live updates down since ${hhmm(down.since)} · polling instead, numbers may lag${dropped}`}
        short="Live updates are down. Numbers may lag."
      />
    ) : onlyWriters ? (
      `the desk reads ${writers[0].used}`
    ) : (
      <Both
        long={`${checks} failing · see Agent health`}
        short={`${checks} failing.`}
      />
    );
  return (
    <UiAlert variant="destructive" className="alert border-bad/40 bg-bad/10">
      <TriangleAlert />
      <AlertTitle className="text-sm font-semibold">
        <Both long={title} short={count} />
      </AlertTitle>
      <AlertDescription className="alert-s text-xs">{sub}</AlertDescription>
      <AlertAction className="max-md:hidden">
        <a
          className="alert-link text-sm font-semibold underline"
          href="#problems"
          onClick={(e) => {
            e.preventDefault();
            onSeeProblems();
          }}
        >
          See problems
        </a>
      </AlertAction>
    </UiAlert>
  );
};

/** The label above the widgets the problems leave stale; empty without problems */
export const frozenLabel = (m: Model): string => {
  const frozen = frozenAt(m.problems);
  return frozen === null ? '' : `EVERYTHING ELSE · FROZEN AT ${hhmm(frozen)}`;
};

export const FrozenLabel = ({ m }: { m: Model }) => <>{frozenLabel(m)}</>;

type Card = {
  kind: string;
  title: string;
  time: ReactNode;
  body: ReactNode;
  /** Shows in place of the body, which then folds away with `extra` */
  short?: ReactNode;
  /** Folded with the body */
  extra?: ReactNode;
  /** Beside the fold's trigger, always visible */
  actions?: ReactNode;
};

type CardProps = {
  m: Model;
  now: Date;
  actions: ProblemActions;
  /** The parse card's raw row, for its copy button */
  raw: RefObject<HTMLPreElement | null>;
};

const connectionCard = (
  p: Extract<Problem, { kind: 'connection' }>,
  { now, actions }: CardProps
): Card => {
  const line = [
    p.status ?? 'not connected',
    ...(p.retries > 0 ? [`dropped ${p.retries}×`] : [])
  ].join(' · ');
  const never = p.retries === 0;
  return {
    kind: 'connection',
    title: never ? 'Realtime channel not connected' : 'Realtime channel closed',
    time: <Tick fmt="for" from={p.since} now={now} />,
    body: never
      ? `Live updates have not connected since ${hhmmss(p.since)}. The desk polls instead, so numbers may lag by up to a minute and Linear by up to 5.`
      : `Live updates dropped at ${hhmmss(p.since)}. The desk polls instead, so numbers may lag by up to a minute and Linear by up to 5; PR states and waits update on the next poll.`,
    short: `${never ? 'Not connected.' : `Dropped ${p.retries}×.`} Polling; numbers may lag.`,
    extra: (
      <span className="p-mono font-mono text-xs text-muted-foreground">
        {line}
        {p.nextAt === null ? null : (
          <Tick fmt="next" from={p.nextAt} now={now} />
        )}
      </span>
    ),
    actions: (
      <>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={actions.reconnect}
        >
          Reconnect now
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={actions.reload}
        >
          Reload desk
        </Button>
      </>
    )
  };
};

const parseCard = (
  p: Extract<Problem, { kind: 'data'; reason: 'parse' }>,
  { actions, raw }: CardProps
): Card => {
  const fields = p.issues.length
    ? `The row fails at ${p.issues.map((i) => i.path).join(', ')}.`
    : 'The row does not match the shape the desk reads.';
  const good =
    p.goodAt === null
      ? 'and has no good snapshot yet'
      : `and keeps the last good snapshot, from ${hhmm(p.goodAt)}`;
  return {
    kind: 'data',
    title: "queue_state doesn't parse",
    time: `since ${hhmm(p.rowAt)}`,
    body: `${fields} The desk ignores the row ${good}.`,
    short:
      p.goodAt === null
        ? 'No good snapshot yet.'
        : `Showing the last good snapshot, from ${hhmm(p.goodAt)}.`,
    extra: (
      <div>
        <pre
          className={cn(
            'raw max-h-56 overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs text-foreground',
            p.issues.length && 'rounded-b-none'
          )}
          ref={raw}
        >
          {JSON.stringify(p.view, null, 2)}
        </pre>
        {p.issues.length ? (
          <pre className="raw-marks -mt-px overflow-x-auto rounded-md rounded-t-none border border-border bg-muted px-3 py-2.5 font-mono text-xs text-foreground">
            {p.issues.map((i, n) => (
              <span key={`${i.path}-${n}`}>
                {n ? '\n' : ''}
                {i.path}:{' '}
                <mark className="bg-transparent text-bad-text">
                  {i.missing ? '⟨missing⟩' : '⟨invalid⟩'}
                </mark>
              </span>
            ))}
          </pre>
        ) : null}
      </div>
    ),
    actions: (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          if (raw.current) actions.copyRow(raw.current);
        }}
      >
        Copy raw row
      </Button>
    )
  };
};

const staleCard = (
  p: Extract<Problem, { kind: 'data'; reason: 'stale' }>
): Card => ({
  kind: 'data',
  title: 'queue_state is older than the newest run',
  time: `since ${hhmm(p.since)}`,
  body: `The queue_state row is from ${hhmm(p.since)}, but the newest run started at ${hhmm(p.newestRun)}. The scheduler may have stopped writing it.`
});

const WINDOW =
  QUEUE_WRITER_MIN % 60 === 0
    ? `${QUEUE_WRITER_MIN / 60} h`
    : `${QUEUE_WRITER_MIN} min`;

const writersCard = (
  p: Extract<Problem, { kind: 'data'; reason: 'writers' }>
): Card => ({
  kind: 'data',
  title: 'More than one host publishes the queue',
  time: `last ${hhmm(p.since)}`,
  body: `The desk reads ${p.used}; ${writerList(p.others)} also wrote a queue_state row in the last ${WINDOW}. Stop the scheduler on the host that should not publish: "cdwr agent uninstall" on a Mac, or stop the agent container; a paused scheduler still publishes. The row stops counting once it is older than ${WINDOW}.`,
  short: `Also published by ${p.others.map((o) => o.host).join(', ')}.`
});

const unknownCard = (
  p: Extract<Problem, { kind: 'unknown' }>,
  { m, now, actions }: CardProps
): Card => ({
  kind: 'unknown state',
  title: `${p.host} silent with a run open`,
  time: (
    <>
      <Tick fmt="quiet" from={p.since} now={now} /> · limit{' '}
      {Math.round(p.silentMin)} m
    </>
  ),
  body: "Without a heartbeat the desk can't tell running from crashed, so it says neither.",
  short:
    p.ticket && p.started !== null ? (
      <>
        <IdLink id={p.ticket} inline /> started {hhmm(p.started)} and has no
        finished_at.
      </>
    ) : (
      "Can't tell running from crashed, so it says neither."
    ),
  extra: m.controls ? undefined : (
    <span className="p-note text-xs text-muted-foreground">
      Check the host first, then mark the run abandoned from the CLI or with a
      control token in Settings.
    </span>
  ),
  actions: m.controls ? (
    <>
      <CmdButton
        cmd="abandon"
        className={buttonVariants({ variant: 'outline', size: 'sm' })}
        label={m.controls.confirming ? 'Confirm abandon' : 'Mark run abandoned'}
        view={m.controls.states.abandon}
        onClick={actions.abandon}
      />
      <ControlStatus view={m.controls.states.abandon} />
      <span className="p-note text-xs text-muted-foreground">
        Check the host first.
      </span>
    </>
  ) : undefined
});

const checkCard = (
  p: Extract<Problem, { kind: 'check' }>,
  { actions }: CardProps
): Card => ({
  kind: 'check',
  title: p.name,
  time: p.since === null ? 'never seen' : `since ${hhmm(p.since)}`,
  body: `${p.text}. A failing check says nothing about the queue, so its numbers stand.`,
  short: p.text,
  actions: (
    <Button type="button" variant="outline" size="sm" onClick={actions.health}>
      Agent health ›
    </Button>
  )
});

const card = (p: Problem, props: CardProps): Card => {
  switch (p.kind) {
    case 'check':
      return checkCard(p, props);
    case 'connection':
      return connectionCard(p, props);
    case 'data':
      switch (p.reason) {
        case 'parse':
          return parseCard(p, props);
        case 'stale':
          return staleCard(p);
        case 'writers':
          return writersCard(p);
        default: {
          const unreachable: never = p;
          return unreachable;
        }
      }
    case 'unknown':
      return unknownCard(p, props);
    default: {
      const unreachable: never = p;
      return unreachable;
    }
  }
};

const ProblemCard = ({
  p,
  id,
  ...rest
}: Omit<CardProps, 'raw'> & { p: Problem; id: string | undefined }) => {
  const raw = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  const c = card(p, { ...rest, raw });
  const fold = c.short !== undefined;
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <UiCard
        className="problem gap-2 bg-bad/8 px-4 py-3 ring-bad/30"
        id={id}
        data-kind={p.kind}
        tabIndex={-1}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="bad">{c.kind}</StatusBadge>
          <span className="min-w-0 flex-1 font-semibold">{c.title}</span>
          <span className="p-time font-mono text-xs text-muted-foreground">
            {c.time}
          </span>
        </div>
        <p className="p-body text-sm text-muted-foreground">
          {fold ? c.short : c.body}
        </p>
        {c.actions || fold ? (
          <div className="flex flex-wrap items-center gap-2">
            {c.actions}
            {fold ? (
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                >
                  Why and what to do
                  <ChevronDown />
                </Button>
              </CollapsibleTrigger>
            ) : null}
          </div>
        ) : null}
        {fold ? (
          // Stays mounted while folded so the raw row's ref is there for Copy raw row
          <CollapsibleContent
            forceMount
            hidden={!open}
            className="flex flex-col gap-2"
          >
            <p className="p-body text-sm text-muted-foreground">{c.body}</p>
            {c.extra}
          </CollapsibleContent>
        ) : null}
      </UiCard>
    </Collapsible>
  );
};

/** A problem's identity, so a card keeps its fold when another problem clears */
const cardKey = (p: Problem): string =>
  p.kind === 'check'
    ? problemId(p)
    : p.kind === 'unknown'
      ? `${problemKey(p)}-${p.host}`
      : problemKey(p);

/** One card per problem; the first of each key carries the id an Agent health row links to */
export const Problems = ({
  m,
  now,
  actions
}: {
  m: Model;
  now: Date;
  actions: ProblemActions;
}) => {
  if (!m.problems.length) return null;
  const seen = new Set<ProblemKey>();
  return (
    <>
      <h2 className="problems-h font-mono text-xs font-medium tracking-widest text-bad-text">
        PROBLEMS · {m.problems.length}
      </h2>
      {m.problems.map((p) => {
        const key = problemKey(p);
        const first = p.kind === 'check' || !seen.has(key);
        seen.add(key);
        return (
          <ProblemCard
            key={cardKey(p)}
            p={p}
            id={first ? problemId(p) : undefined}
            m={m}
            now={now}
            actions={actions}
          />
        );
      })}
    </>
  );
};
