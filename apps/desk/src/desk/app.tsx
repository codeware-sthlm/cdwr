import { useEffect, useReducer } from 'react';

import { platformHost } from '../tenants/host';
import { TenantsPage } from '../tenants/page';
import { tenantsView } from '../tenants/status';

import {
  clickSettings,
  closePane,
  closeSettings,
  focusOpener,
  frame,
  guardActions,
  hasAdapter,
  healthActions,
  hideSheet,
  loadNote,
  modelAt,
  openTicket,
  openTicketSheet,
  pauseQueue,
  problemActions,
  refresh,
  reviewNow,
  runNow,
  selectTicket,
  sendPlatform,
  setSnoozedOpen,
  setTreeFilter,
  setTreeOpen,
  settingsClosed,
  sheetActions,
  showActivityFor,
  showPage,
  showQueue,
  showSheet,
  store
} from './actions';
import { Capacity } from './components/capacity';
import { Cards } from './components/cards';
import { GuardPage } from './components/guard';
import { AgentHealth } from './components/health';
import { Overview } from './components/overview';
import {
  Alert,
  FrozenLabel,
  Problems,
  frozenLabel
} from './components/problems';
import { QueuePage } from './components/queue-page';
import { ReviewPanel } from './components/review';
import { SentryPage } from './components/sentry';
import {
  SETTINGS_SUB,
  SETTINGS_TITLE,
  SettingsForm
} from './components/settings';
import { Sheet } from './components/sheet';
import { SHEETS, sheetTitle } from './components/sheets';
import { Shell, type ShellActions } from './components/shell';
import { TicketPane } from './components/ticket-pane';
import { Tiles } from './components/tiles';
import { TreePage } from './components/tree';
import type { Model } from './model';
import { notice } from './notice';
import { press } from './press';
import { type DeskState, ESCAPE_TO, PAGE_TARGET, bucketsLoaded } from './state';
import { useStore } from './store';
import { needsRowsOf } from './view/overview';
import { findingsByTicket } from './view/review';
import { forgetLabelled, waitRows } from './view/waiting';

// The timers and the connection's grace move without an event. A healthy page redraws every 15th second: a host can go silent without one.
const QUIET_SECONDS = 15;

/** Redraws every second while the page is visible; only every 15th second when `quiet` */
const useRedraw = (quiet: boolean): void => {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let seconds = 0;
    const id = setInterval(() => {
      if (document.hidden) return;
      seconds += 1;
      if (quiet && seconds % QUIET_SECONDS !== 0) return;
      redraw();
    }, 1000);
    return () => clearInterval(id);
  }, [quiet]);
};

const fresh = (state: DeskState): string =>
  frame.refreshing
    ? 'Refreshing…'
    : bucketsLoaded(state.data)
      ? state.data.connection.live
        ? ''
        : 'Updated ' +
          new Date(state.data.storedAt || Date.now()).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit'
          })
      : hasAdapter()
        ? 'Loading…'
        : 'Waiting for settings';

/** The frame every sheet and the settings form open in */
const SheetFrame = ({ m, state, now }: Props) => {
  if (frame.settingsShown)
    return (
      <Sheet
        open={frame.settings !== null}
        title={SETTINGS_TITLE}
        sub={SETTINGS_SUB}
        // The form focuses its first field
        focus={false}
        onClose={closeSettings}
        onClosed={settingsClosed}
      >
        {frame.settings ? (
          <SettingsForm
            key={frame.settingsForm}
            {...frame.settings}
            onDone={closeSettings}
          />
        ) : null}
      </Sheet>
    );
  const def = SHEETS[frame.shownSheet];
  return (
    <Sheet
      open={state.ui.openSheet !== null}
      title={sheetTitle(def, m, state)}
      sub={def.sub}
      focus={frame.sheetFocus}
      onClose={hideSheet}
      onClosed={focusOpener}
    >
      <def.Body m={m} state={state} now={now} actions={sheetActions} />
    </Sheet>
  );
};

type Props = { m: Model; state: DeskState; now: Date };

const shell: ShellActions = {
  onPage: (view, focus) => showPage(view, focus ?? true),
  onSettings: clickSettings,
  onRefresh: refresh,
  onPause: pauseQueue,
  onSheet: (id) => showSheet(id),
  onTicket: (id) => openTicket(id),
  onQueue: (tab) => showQueue(tab, null, 'keep')
};

/** The page: the shell around the desk or a full-page view, and the sheet frame */
export const App = () => {
  const state = useStore(store);
  const now = new Date();
  const m = modelAt(now);
  forgetLabelled(state.controls.labelled, m.v ? m.toLabel : null, m.requests);
  const problems = m.problems.length > 0;
  useRedraw(state.data.connection.live && !problems);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open sheet closes on its own Escape, which marks the event handled
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const { view, queueTicket } = store.state.ui;
      // The pane of a ticket closes first; a pane left over on another page is not Escape's
      if (PAGE_TARGET[view].surface === 'queue' && queueTicket !== null)
        closePane();
      else {
        const back = ESCAPE_TO[view];
        if (back) showPage(back);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const view = state.ui.view;
  // Worked out once a render for the shell, the Overview and its Needs you card
  const tenants = tenantsView(state.data.tenants, now);
  const waits = m.runs ? waitRows(m, state.details, now) : [];
  const needs = needsRowsOf(waits);
  const surface = PAGE_TARGET[view].surface;
  const label = frozenLabel(m);
  const note = notice(state.errors, hasAdapter());
  const platform = {
    can: state.controls.target !== null,
    host: platformHost(m.runs?.host ?? null, m.runs?.job?.host ?? null),
    commands: m.platformCommands,
    send: sendPlatform
  };
  return (
    <>
      <Shell
        m={m}
        state={state}
        now={now}
        tenants={tenants}
        waits={waits}
        fresh={fresh(state)}
        actions={shell}
      >
        <div className="wrap mx-auto flex w-full max-w-7xl flex-col gap-3 md:gap-6">
          {problems && surface !== 'overview' ? (
            <div id="alert">
              <Alert m={m} onSeeProblems={problemActions.seeProblems} />
            </div>
          ) : null}

          {note.hidden ? null : (
            <div
              id="notice"
              className={
                note.severe
                  ? 'bg-bad-soft text-bad-text rounded-lg px-4 py-3 text-sm'
                  : 'bg-warn-soft text-warn-text rounded-lg px-4 py-3 text-sm'
              }
            >
              {note.text}
            </div>
          )}

          {surface === 'overview' ? (
            <main id="overview" aria-label="Overview">
              <h1 id="overview-title" tabIndex={-1} className="sr-only">
                Overview
              </h1>
              <Overview
                m={m}
                state={state}
                now={now}
                platform={platform}
                tenants={tenants}
                needs={needs}
                actions={{
                  onPage: (next) => showPage(next),
                  onPress: press,
                  onSnoozed: () => {
                    setSnoozedOpen(true);
                    showSheet('before');
                  },
                  onSeeProblems: problemActions.seeProblems
                }}
              />
            </main>
          ) : surface === 'sentry' ? (
            <main id="sentry" aria-label="Sentry tickets">
              <h1 id="sentry-title" tabIndex={-1} className="sr-only">
                Sentry
              </h1>
              <SentryPage m={m} />
            </main>
          ) : surface === 'health' ? (
            <main
              id="health"
              className="health-view flex flex-col gap-3 md:gap-4"
              aria-labelledby="health-title"
            >
              <AgentHealth m={m} now={now} actions={healthActions} />
            </main>
          ) : surface === 'guard' ? (
            <main
              id="guard"
              className="guard-view flex flex-col gap-3 md:gap-4"
              aria-labelledby="guard-title"
            >
              <GuardPage
                m={m}
                now={now}
                actions={guardActions}
                sending={state.controls.guardSending}
                notes={state.controls.guardNotes}
              />
            </main>
          ) : surface === 'platform' ? (
            <main
              id="platform"
              className="platform-view flex flex-col gap-3 md:gap-4"
              aria-labelledby="platform-title"
            >
              <TenantsPage
                data={state.data.tenants}
                now={now}
                platform={platform}
              />
            </main>
          ) : surface === 'queue' ? (
            <main
              id="queue"
              className="flex flex-col gap-3 md:gap-4"
              aria-labelledby="queue-title"
            >
              <h1 id="queue-title" tabIndex={-1} className="sr-only">
                Queue
              </h1>
              <QueuePage
                m={m}
                state={state}
                now={now}
                onTab={(tab) => showQueue(tab, null, false)}
                onSelect={selectTicket}
                onPress={press}
                waits={waits}
                pane={
                  state.ui.queueTicket === null ? null : (
                    <TicketPane
                      m={m}
                      state={state}
                      now={now}
                      ticket={state.ui.queueTicket}
                      onClose={closePane}
                      onNote={loadNote}
                      waits={waits}
                      onPress={press}
                      onActivity={showActivityFor}
                      onDetails={(id) => openTicketSheet(id)}
                    />
                  )
                }
                tree={
                  <TreePage
                    m={m}
                    details={state.details}
                    now={now}
                    filter={state.ui.tree}
                    onFilter={setTreeFilter}
                    open={state.ui.treeOpen}
                    onOpen={setTreeOpen}
                    onAgent={() => showPage('overview')}
                    onTicket={(id) => openTicket(id)}
                    findings={findingsByTicket(
                      state.data.reviews,
                      state.data.dismissals
                    )}
                    review={
                      <ReviewPanel
                        review={state.data.reviews}
                        now={now}
                        can={state.controls.target !== null}
                        busy={state.controls.reviewing}
                        note={state.controls.reviewNote}
                        onReview={reviewNow}
                        onTicket={(id) => openTicket(id)}
                      />
                    }
                  />
                }
              />
            </main>
          ) : (
            <>
              <h1 id="agent-title" tabIndex={-1} className="sr-only">
                Agent
              </h1>
              <section
                className="cards flex flex-wrap gap-3 md:gap-4"
                id="cards"
                aria-label="Session and what waits on you"
              >
                <Cards
                  m={m}
                  details={state.details}
                  now={now}
                  snoozedOpen={state.ui.snoozedOpen}
                  onSnoozedOpen={setSnoozedOpen}
                  onSheet={(id) => showSheet(id)}
                />
              </section>
              {problems ? (
                <section
                  className="problems flex flex-col gap-3"
                  id="problems"
                  aria-label="Problems"
                >
                  <Problems m={m} now={now} actions={problemActions} />
                </section>
              ) : null}
              {label ? (
                <h2
                  className="frozen-label text-muted-foreground font-mono text-xs font-medium tracking-widest"
                  id="frozen-label"
                >
                  <FrozenLabel m={m} />
                </h2>
              ) : null}
              <section
                className={label ? 'capacity frozen opacity-45' : 'capacity'}
                id="capacity"
                aria-label="Capacity: limits and hosts"
              >
                <Capacity
                  m={m}
                  onSheet={(id) => showSheet(id)}
                  onView={(next) => showPage(next)}
                  pause={pauseQueue}
                  run={runNow}
                />
              </section>
              <nav
                className={
                  label
                    ? 'more frozen flex flex-col gap-3 opacity-45'
                    : 'more flex flex-col gap-3'
                }
                id="more"
                aria-label="More detail"
              >
                <Tiles
                  m={m}
                  state={state}
                  now={now}
                  onSheet={(id) => showSheet(id)}
                />
              </nav>
            </>
          )}
        </div>
      </Shell>
      <SheetFrame m={m} state={state} now={now} />
    </>
  );
};
