import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import type { TenantsView } from '../../tenants/status';
import type { Model } from '../model';
import { type DeskState, type View, bucketsLoaded } from '../state';
import { LOOP_KIND_TEXT, type Loop } from '../view/loops';
import { loopButtonsOf, loopSecondaryOf } from '../view/needs-buttons';
import {
  type Motion,
  type NeedsRow,
  agentWidget,
  databaseWidget,
  deploysWidget,
  sentryWidget,
  sitesWidget
} from '../view/overview';
import {
  type FlowTarget,
  decideCounts,
  digestOf,
  inFlight
} from '../view/overview-flow';
import { type PhonePill, phoneOverview } from '../view/phone';

import { DecideChips } from './decide-page';
import { ageOf } from './open-loops';
import type { OverviewActions } from './overview';
import { SinceCard } from './overview-aside';
import { PressButton } from './row-actions';
import { toneDot } from './status-badge';

// The phone's Overview: the state as pills, the open loops by group with their buttons, In flight as
// one line, what waits for a decision as chips, and what happened since you last looked, folded.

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

/** A pill, a button when the phone has a page for it */
const Pill = ({
  pill,
  onOpen
}: {
  pill: PhonePill;
  onOpen: (page: View) => void;
}) => {
  const body = (
    <>
      <span className={toneDot({ tone: pill.tone })} aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-xs text-muted-foreground">
          {pill.title}
        </span>
        <span className="truncate text-sm">{pill.headline}</span>
      </span>
    </>
  );
  const { page } = pill;
  return page === null ? (
    <div
      className="flex min-w-0 items-center gap-2 rounded-md border bg-card px-2.5 py-2"
      data-pill={pill.part}
      data-tone={pill.tone}
    >
      {body}
    </div>
  ) : (
    <button
      type="button"
      className="flex min-w-0 items-center gap-2 rounded-md border bg-card px-2.5 py-2 text-left"
      data-pill={pill.part}
      data-tone={pill.tone}
      onClick={() => onOpen(page)}
    >
      {body}
    </button>
  );
};

const GROUP_TONE = {
  broken: 'text-bad-text',
  waiting: 'text-foreground',
  watching: 'text-muted-foreground'
} as const;

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  tenants: TenantsView;
  motions: readonly Motion[];
  loops: readonly Loop[];
  needs: readonly NeedsRow[];
  actions: OverviewActions;
  /** The Overview mark in ms, read when the Overview shows (see `OverviewSeen`) */
  mark: number | null;
  /** The problems banner; the page draws it for every page but the Overview */
  problems?: ReactNode;
};

/** The Overview on the phone */
export const PhoneOverview = ({
  m,
  state,
  now,
  tenants,
  motions,
  loops,
  needs,
  actions,
  mark,
  problems = null
}: Props) => {
  const { data } = state;
  const view = phoneOverview(
    [
      sitesWidget(tenants, motions, now),
      deploysWidget(loops, motions, m, tenants, now),
      databaseWidget(tenants, now),
      sentryWidget(m, tenants, now),
      agentWidget(m, state.details, now)
    ],
    loops,
    inFlight(m, data.flow?.segments ?? null, now),
    decideCounts(m, data, now),
    digestOf(mark, m, tenants, data, bucketsLoaded(data), now),
    now
  );
  const buttonOf = loopButtonsOf(m, state, needs, now.getTime());
  const secondaryOf = loopSecondaryOf(m, state);
  const open = (target: FlowTarget) =>
    target.page === 'queue'
      ? actions.onQueue(target.tab)
      : actions.onPage(target.page);
  // A ticketless loop opens where it is shown best, as on the desktop; the phone has no Queue page, so any other has no target
  const openOf = (loop: Loop): (() => void) | null => {
    const { ticket } = loop;
    if (ticket !== null) return () => actions.onTicket(ticket);
    if (loop.kind === 'deploy-failed') return () => actions.onSites('deploys');
    if (loop.kind === 'command-refused') return () => actions.onSites('sites');
    return null;
  };
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="phone-overview">
      <section
        aria-label="State"
        className="grid grid-cols-2 gap-2"
        data-testid="phone-pills"
      >
        {view.pills.map((p) => (
          <Pill key={p.part} pill={p} onOpen={actions.onPage} />
        ))}
      </section>
      {problems}
      <Section title="Open loops" count={view.loopCount}>
        <Card className="gap-0 py-0" aria-label="Open loops">
          {view.loops.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {m.runs === null ? 'Loading…' : 'No open loops'}
            </p>
          ) : (
            view.loops.map((g) => (
              <div
                key={g.group}
                data-group={g.group}
                role="group"
                aria-label={g.title}
              >
                <h3
                  className={cn(
                    'border-t px-3 pt-2 pb-1 text-xs font-semibold first:border-t-0',
                    GROUP_TONE[g.group]
                  )}
                >
                  {g.title}{' '}
                  <span className="font-mono font-normal">
                    {g.loops.length}
                  </span>
                </h3>
                <ul>
                  {g.loops.map((l) => {
                    const button = g.group === 'watching' ? null : buttonOf(l);
                    const secondary =
                      g.group === 'watching' ? null : secondaryOf(l);
                    const age = ageOf(l.since, now);
                    const target = openOf(l);
                    const text = (
                      <span className="grid min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="truncate">
                            {LOOP_KIND_TEXT[l.kind]}
                          </span>
                          {age ? (
                            <span className="ml-auto flex-none font-mono">
                              {age}
                            </span>
                          ) : null}
                        </span>
                        <span className="truncate text-sm">
                          {l.ticket ? (
                            <span className="font-mono font-semibold">
                              {l.ticket} ·{' '}
                            </span>
                          ) : null}
                          {l.why}
                        </span>
                      </span>
                    );
                    return (
                      <li
                        key={l.id}
                        className="relative grid min-w-0 gap-1 px-3 py-2"
                        data-loop={l.id}
                        data-group={l.group}
                      >
                        {target ? (
                          <button
                            type="button"
                            className="flex w-full min-w-0 items-center gap-2 text-left after:absolute after:inset-0"
                            data-open
                            onClick={target}
                          >
                            {text}
                            <ChevronRight
                              className="size-4 flex-none text-muted-foreground"
                              aria-hidden="true"
                            />
                          </button>
                        ) : (
                          <div className="flex w-full min-w-0 items-center gap-2 text-left">
                            {text}
                          </div>
                        )}
                        {button ? (
                          <div className="relative min-w-0">
                            <div className="flex gap-2">
                              <PressButton
                                button={button}
                                primary={false}
                                onPress={actions.onPress}
                              />
                              {secondary ? (
                                <PressButton
                                  button={secondary}
                                  primary={false}
                                  onPress={actions.onPress}
                                />
                              ) : null}
                            </div>
                            {(button.note ?? secondary?.note) ? (
                              <p
                                role="alert"
                                className="mt-1 text-xs text-bad-text"
                                data-note
                              >
                                {button.note ?? secondary?.note}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </Card>
      </Section>
      <p className="text-sm" aria-label="In flight" data-testid="phone-flight">
        <button
          type="button"
          className="text-left"
          onClick={() => actions.onPage('progress')}
        >
          <span className="font-semibold">In flight</span>{' '}
          <span className="text-muted-foreground">
            {view.flight ?? 'Loading…'}
          </span>
        </button>
      </p>
      {view.decide.length ? (
        <Section title="Decide when you have time">
          <DecideChips rows={view.decide} onOpen={open} />
        </Section>
      ) : null}
      <details
        className="rounded-md border px-3 py-2"
        data-testid="phone-digest"
      >
        <summary className="cursor-pointer text-sm font-semibold">
          Since you last looked{' '}
          <span className="text-xs font-normal text-muted-foreground">
            {view.since}
          </span>
        </summary>
        <div className="mt-2">
          <SinceCard
            digest={view.digest}
            now={now}
            onActivity={() => actions.onPage('activity')}
          />
        </div>
      </details>
    </div>
  );
};
