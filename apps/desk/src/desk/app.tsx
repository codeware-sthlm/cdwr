import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { cn } from '@codeware/shared/util/ui';
import { useEffect, useMemo, useReducer, useRef } from 'react';

import { platformHost } from '../tenants/host';
import { tenantsView } from '../tenants/status';

import {
  acceptProposal,
  applyChatEdit,
  askAbout,
  captureNote,
  chatNow,
  clearChatPrefill,
  clearLater,
  clickSettings,
  closeChatThread,
  closePane,
  closeSettings,
  copyText,
  dismissChatProposal,
  dismissFinding,
  doneItem,
  dropItem,
  fileChatDraft,
  frame,
  guardActions,
  hasAdapter,
  healthActions,
  labelChatThread,
  loadDone,
  loadNote,
  modelAt,
  muteSlack,
  openTicket,
  pauseQueue,
  pileAdd,
  pileRemove,
  pressChatProposal,
  problemActions,
  refresh,
  reopenChatThread,
  requestTriage,
  reviewNow,
  searchChatMessages,
  selectActivityTicket,
  selectAgentItem,
  selectChatThread,
  selectCinemaCard,
  selectGuardArea,
  selectNotReadyCard,
  selectRefineTicket,
  selectSentryTicket,
  selectSite,
  selectTicket,
  selectTreeTicket,
  sendChatMessage,
  sendDismissBatch,
  sendLater,
  sendPlatform,
  sendReady,
  sendSeen,
  setActFilter,
  setNoticeFilter,
  setRefineFilter,
  setReviewOpen,
  setTreeFilter,
  setTreeFinished,
  setTreeOpen,
  setTreeOpenAll,
  settingsClosed,
  showActivity,
  showActivityFor,
  showAgent,
  showCinema,
  showOlderDone,
  showPage,
  showQueue,
  showSites,
  store
} from './actions';
import { dismissBatchState, readyCommandStates } from './commands';
import { ActivityPage } from './components/activity-page';
import { AgentPage } from './components/agent-page';
import { HostPane, RunPane } from './components/agent-panes';
import { ChatPage } from './components/chat';
import { CinemaPage } from './components/cinema-page';
import { DatabasePage } from './components/database-page';
import { DecidePage } from './components/decide-page';
import { DeployRunPane } from './components/deploy-run-pane';
import { PageColumn, panePage } from './components/detail-pane';
import { GuardAreaPane, GuardPage } from './components/guard';
import type { NotReadyActions } from './components/not-ready-page';
import { Overview, type OverviewActions } from './components/overview';
import { PhoneOverview } from './components/phone-overview';
import { PhoneTickets } from './components/phone-tickets';
import { PilePage } from './components/pile-page';
import { PlatformPage } from './components/platform-page';
import {
  Alert,
  FrozenLabel,
  Problems,
  frozenLabel
} from './components/problems';
import { ProgressPage } from './components/progress-page';
import { QueuePage } from './components/queue-page';
import { QueueTree } from './components/queue-tree';
import { RefinementPage, RefinementPane } from './components/refinement';
import { ReviewPanel } from './components/review';
import { SentryPage } from './components/sentry';
import {
  SETTINGS_SUB,
  SETTINGS_TITLE,
  SettingsForm
} from './components/settings';
import { PHONE, Sheet, useMedia } from './components/sheet';
import { Shell, type ShellActions } from './components/shell';
import { SitePane } from './components/site-pane';
import { SitesPage } from './components/sites-page';
import { TicketPane, paneActions } from './components/ticket-pane';
import { TicketsPage } from './components/tickets-page';
import { TOUCH } from './device';
import { issueIndex } from './model';
import { notice } from './notice';
import { press } from './press';
import { OverviewSeen, useActivityMark, useActivitySeen } from './seen';
import { type DeskState, PAGE_TARGET, bucketsLoaded } from './state';
import { useStore } from './store';
import { hostPane, runPane } from './view/agent';
import { askOrResume } from './view/card-threads';
import { muteControl } from './view/controls';
import { deckFromData } from './view/deck';
import { guardAreaPane } from './view/guard';
import { loopsOf, siteLoops } from './view/loops';
import { inMotion, needsRowsOf, ready } from './view/overview';
import { type FlowTarget, decideCounts } from './view/overview-flow';
import { paneOf } from './view/pane';
import { phoneDecides, phoneProgress } from './view/phone';
import {
  type RefineRow,
  refineAskText,
  refineRow,
  refinementView
} from './view/refinement';
import { findingsByTicket } from './view/review';
import { effectiveMark } from './view/seen';
import { deployAppRows, deployRows, deployRunOf, sitePane } from './view/sites';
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

/** The settings form, in a sheet of its own while it is shown */
const SettingsFrame = () => {
  const touch = useMedia(TOUCH);
  return frame.settingsShown ? (
    <Sheet
      open={frame.settings !== null}
      title={SETTINGS_TITLE}
      sub={SETTINGS_SUB}
      // Without a soft keyboard the form focuses its first field; with one the sheet focuses Close, when the user opened it
      focus={touch && frame.settingsByUser}
      onClose={closeSettings}
      onClosed={settingsClosed}
    >
      {frame.settings ? (
        <SettingsForm
          key={frame.settingsForm}
          {...frame.settings}
          autoFocus={!touch}
          onDone={closeSettings}
          tab={frame.settingsTab}
          mute={muteControl(
            modelAt(new Date()).controls,
            new Date(),
            muteSlack
          )}
        />
      ) : null}
    </Sheet>
  ) : null;
};

const shell: ShellActions = {
  onPage: (view, focus) => showPage(view, focus ?? true),
  onSettings: clickSettings,
  onCapture: captureNote,
  onPause: pauseQueue,
  onTicket: (id) => openTicket(id),
  onIdea: (id) => showCinema(id),
  onQueue: (tab) => showQueue(tab, null, 'keep'),
  onSites: (tab) => showSites(tab, null, 'keep'),
  onAgent: (tab) => showAgent(tab, null, 'keep'),
  onPress: press
};

/** The page: the shell around the desk or a full-page view, and the sheet frame */
export const App = () => {
  const state = useStore(store);
  const onPhone = useMedia(PHONE);
  const now = new Date();
  const m = modelAt(now);
  forgetLabelled(state.controls.labelled, m.v ? m.toLabel : null, m.requests);
  const problems = m.problems.length > 0;
  useRedraw(state.data.connection.live && !problems);

  // Whether a site pane is drawn: a key that names no row (a removed tenant, tenants not loaded) is no pane
  const siteShown = useRef(false);
  // Whether a run or host pane is drawn: an id that names no row is no pane
  const agentShown = useRef(false);
  // Whether an area pane is drawn: an area that names no row is no pane
  const guardShown = useRef(false);
  // Whether a Sentry ticket pane is drawn
  const sentryShown = useRef(false);
  // Whether a Refinement ticket pane is drawn
  const refineShown = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open sheet closes on its own Escape, which marks the event handled
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const { view, queueTicket } = store.state.ui;
      const { surface } = PAGE_TARGET[view];
      // A pane closes first; one left over on another page is not Escape's
      if (
        (surface === 'queue' && queueTicket !== null) ||
        (surface === 'tickets' && store.state.ui.ticketsTicket !== null) ||
        (surface === 'sites' && siteShown.current) ||
        (surface === 'agent' && agentShown.current) ||
        (surface === 'sentry' && sentryShown.current) ||
        (surface === 'guard' && guardShown.current) ||
        (surface === 'refinement' && refineShown.current) ||
        (surface === 'activity' && store.state.ui.activityTicket !== null)
      )
        closePane();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const view = state.ui.view;
  // The Activity tab of the Activity page moves the seen mark to the newest agent row it shows; Notices shows none.
  // With a control token it waits for the host the command goes to
  // The badge reads the later of the shared and the stored mark; with a token the send reads the shared one alone,
  // so a mark kept in storage after a failed send is sent again once the function answers
  const activityMark = useActivityMark(state.data.deskMarks);
  useActivitySeen(
    PAGE_TARGET[view].surface === 'activity' &&
      state.ui.activityTab === 'activity' &&
      (state.controls.target === null || Boolean(m.controls?.host)),
    state.data.activity,
    state.controls.target === null
      ? activityMark
      : effectiveMark(state.data.deskMarks, null),
    sendSeen
  );
  // Worked out once a render for the shell, the Overview and its Needs you card
  const tenants = tenantsView(state.data.tenants, now);
  const waits = m.runs ? waitRows(m, state.details, now) : [];
  const needs = needsRowsOf(waits);
  const sites = ready(tenants)?.problems ?? [];
  // Without the runs only the tenants' deploys are known, which still count
  const loops = m.runs
    ? loopsOf(m, state.details, now, sites, waits)
    : siteLoops(sites);
  // The Ready commands, for the Not ready deck
  const readyStates = readyCommandStates(
    state.data.deskCommands ?? [],
    now.getTime()
  );
  const surface = PAGE_TARGET[view].surface;
  // The Not ready deck, for the phone's Decide page and the Queue's Not ready tab
  const deck = deckFromData(m, state.data, state.ui.refineFilter, now);
  const notReadyActions: NotReadyActions = {
    ready: sendReady,
    later: sendLater,
    clearLater,
    pile: pileAdd,
    ask: (item, text) => askAbout(item, text)
  };
  const motions = inMotion(
    m,
    state.data.githubEvents,
    state.data.deployRuns,
    now
  );
  const overviewActions: OverviewActions = {
    onPage: (next) => showPage(next),
    onSites: (tab) => showSites(tab, null, false),
    onQueue: (tab) => showQueue(tab, null, false),
    onPress: press,
    onSeeProblems: problemActions.seeProblems,
    onTicket: (id) => openTicket(id)
  };
  // A Decide row opens its page, or its tab of the Queue (the phone's Decide page for Not ready)
  const openFlow = (target: FlowTarget) =>
    target.page === 'queue'
      ? showQueue(target.tab, null, false)
      : showPage(target.page);
  const deploysTab = surface === 'sites' && state.ui.sitesTab === 'deploys';
  // A run that is not among the listed ones (a hand-typed link, one aged out) is no pane
  const deployRunView =
    deploysTab && state.ui.sitesKey !== null
      ? deployRunOf(deployRows(state.data.deployRuns, now), state.ui.sitesKey)
      : null;
  const sitePaneView =
    surface === 'sites' && !deploysTab && state.ui.sitesKey !== null
      ? sitePane(
          tenants,
          state.ui.sitesKey,
          motions,
          state.data.deployRuns,
          m.sentry,
          now,
          m.sentryClosed
        )
      : null;
  siteShown.current = sitePaneView !== null || deployRunView !== null;
  const { agentTab, agentId } = state.ui;
  const agentPane = surface === 'agent' && agentId !== null;
  const runPaneView =
    agentPane && agentTab === 'runs'
      ? runPane(m, state.details, state.data.usage, agentId)
      : null;
  const hostPaneView =
    agentPane && agentTab === 'hosts' ? hostPane(m, agentId) : null;
  agentShown.current = runPaneView !== null || hostPaneView !== null;
  const guardArea =
    surface === 'guard' &&
    state.ui.guardArea !== null &&
    guardAreaPane(m, state.ui.guardArea) !== null
      ? state.ui.guardArea
      : null;
  guardShown.current = guardArea !== null;
  // A ticket that is no open sentry ticket (a hand-typed link, one closed meanwhile) is no pane
  const sentryTicket =
    surface === 'sentry' && m.sentry.some((r) => r.id === state.ui.sentryTicket)
      ? state.ui.sentryTicket
      : null;
  sentryShown.current = sentryTicket !== null;
  // A ticket the index does not hold (a hand-typed link, one closed since the run) is no pane; a filter that hides its row leaves it open
  const { refinement, dismissals } = state.data;
  const { refineFilter } = state.ui;
  // The buckets map changes in place: its refresh time tells the memo a status moved
  const { buckets, closed: closedIssues, done, storedAt } = state.data;
  const refineView = useMemo(
    () =>
      surface === 'refinement'
        ? refinementView(
            refinement,
            dismissals,
            refineFilter,
            now,
            issueIndex({ buckets, closed: closedIssues, done })
          )
        : null,
    [
      surface,
      refinement,
      dismissals,
      refineFilter,
      now,
      buckets,
      storedAt,
      closedIssues,
      done
    ]
  );
  const refineSelected = refineRow(refineView, state.ui.refineTicket);
  refineShown.current = refineSelected !== null;
  // The ticket pane's PR mark, buttons and ⋯ menu, and its Ask about the proposals
  const refinePaneOf = (row: RefineRow) => {
    const view = paneOf(m, state, row.ticket, now, waits);
    return {
      row,
      pr: view.pr,
      ...paneActions({ m, state, now, view, onPress: press }),
      ask: askOrResume(state.data.chatThreads ?? [], row.ticket, {
        kind: 'ask',
        text: refineAskText(row)
      })
    };
  };
  const refinePane =
    refineSelected === null ? null : refinePaneOf(refineSelected);
  // The ticket pane of the Tickets, Sentry or Activity page, the Queue's own
  const ticketPane = (ticket: string | null) =>
    ticket === null ? null : (
      <TicketPane
        m={m}
        state={state}
        now={now}
        ticket={ticket}
        onClose={closePane}
        onNote={loadNote}
        waits={waits}
        onPress={press}
        onActivity={showActivityFor}
        onDismiss={dismissFinding}
        onDrop={dropItem}
        onDone={doneItem}
        onCopy={copyText}
      />
    );
  const label = frozenLabel(m);
  const note = notice(state.errors, hasAdapter(), state.refusedOpen);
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
        activityMark={activityMark}
        tenants={tenants}
        siteKey={
          sitePaneView === null && deployRunView === null
            ? null
            : state.ui.sitesKey
        }
        agentItem={
          runPaneView
            ? { id: runPaneView.run.id, label: runPaneView.run.when }
            : hostPaneView
              ? { id: hostPaneView.host.id }
              : { id: null }
        }
        waits={waits}
        loops={loops}
        now={now}
        fresh={fresh(state)}
        actions={shell}
      >
        <div
          className={cn(
            'wrap mx-auto flex w-full max-w-7xl flex-col gap-3 md:gap-6',
            // A page with a pane is bounded by the screen on a wide one, so the list and the
            // pane each scroll on their own; any other page grows and scrolls as one
            panePage(view) && 'xl:min-h-0 xl:flex-1'
          )}
        >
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
                  ? 'flex items-center justify-between gap-3 rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad-text'
                  : 'flex items-center justify-between gap-3 rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn-text'
              }
            >
              <span>{note.text}</span>
              {note.retry ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={refresh}
                >
                  Try again
                </Button>
              ) : null}
            </div>
          )}

          {surface === 'overview' ? (
            <main id="overview" aria-label="Overview">
              <h1 id="overview-title" tabIndex={-1} className="sr-only">
                Overview
              </h1>
              <OverviewSeen>
                {(mark) =>
                  onPhone ? (
                    <PhoneOverview
                      m={m}
                      state={state}
                      now={now}
                      tenants={tenants}
                      motions={motions}
                      loops={loops}
                      needs={needs}
                      actions={overviewActions}
                      mark={mark}
                      problems={
                        problems ? (
                          <Alert
                            m={m}
                            onSeeProblems={problemActions.seeProblems}
                          />
                        ) : null
                      }
                    />
                  ) : (
                    <Overview
                      m={m}
                      state={state}
                      now={now}
                      platform={platform}
                      tenants={tenants}
                      motions={motions}
                      loops={loops}
                      needs={needs}
                      actions={overviewActions}
                      mark={mark}
                    />
                  )
                }
              </OverviewSeen>
            </main>
          ) : surface === 'decide' ? (
            <main
              id="decide"
              className="min-w-0"
              aria-labelledby="decide-title"
            >
              <h1 id="decide-title" tabIndex={-1} className="sr-only">
                Decide
              </h1>
              <DecidePage
                decide={phoneDecides(decideCounts(m, state.data, now)).filter(
                  // The deck is under the chips: its own chip would go nowhere
                  (r) =>
                    !(r.link.page === 'queue' && r.link.tab === 'not-ready')
                )}
                onOpenDecide={openFlow}
                pile={state.data.deck ? state.data.deck.pile.length : null}
                onPile={() => showPage('pile')}
                deck={deck}
                loaded={m.runs !== null}
                deckLoaded={state.data.deck !== null}
                ticket={state.ui.notReadyTicket}
                onShow={selectNotReadyCard}
                can={m.controls !== null}
                now={now}
                readyStates={readyStates}
                sending={state.controls.deckSending}
                notes={state.controls.deckNotes}
                actions={notReadyActions}
                threads={state.data.chatThreads ?? []}
                onPress={press}
              />
            </main>
          ) : surface === 'pile' ? (
            <main id="pile" className="min-w-0" aria-labelledby="pile-title">
              <h1 id="pile-title" tabIndex={-1} className="sr-only">
                Dismiss pile
              </h1>
              <PilePage
                pile={state.data.deck?.pile ?? []}
                loaded={state.data.deck !== null}
                can={m.controls !== null}
                batch={dismissBatchState(
                  state.data.deskCommands ?? [],
                  now.getTime()
                )}
                sending={state.controls.deckSending}
                notes={state.controls.deckNotes}
                actions={{ remove: pileRemove, apply: sendDismissBatch }}
              />
            </main>
          ) : surface === 'platform' ? (
            <main
              id="platform"
              className="min-w-0"
              aria-labelledby="platform-title"
            >
              <h1 id="platform-title" tabIndex={-1} className="sr-only">
                Platform
              </h1>
              <PlatformPage
                tenants={tenants}
                motions={motions}
                sentry={m.sentry}
                api={platform}
              />
            </main>
          ) : surface === 'progress' ? (
            <main
              id="progress"
              className="min-w-0"
              aria-labelledby="progress-title"
            >
              <h1 id="progress-title" tabIndex={-1} className="sr-only">
                In progress
              </h1>
              <ProgressPage
                progress={phoneProgress(m, state.details)}
                loaded={m.runs !== null}
                item={frame.progressItem}
              />
            </main>
          ) : surface === 'sentry' ? (
            <PageColumn as="main" id="sentry" aria-labelledby="sentry-title">
              <h1 id="sentry-title" tabIndex={-1} className="sr-only">
                Sentry
              </h1>
              <SentryPage
                m={m}
                state={state}
                now={now.getTime()}
                selected={sentryTicket}
                onSelect={selectSentryTicket}
                pane={ticketPane(sentryTicket)}
                threads={state.data.chatThreads ?? []}
                onPress={press}
              />
            </PageColumn>
          ) : surface === 'refinement' ? (
            <PageColumn
              as="main"
              id="refinement"
              aria-labelledby="refinement-title"
            >
              <h1 id="refinement-title" tabIndex={-1} className="sr-only">
                Refinement
              </h1>
              <RefinementPage
                view={refineView}
                now={now}
                filter={state.ui.refineFilter}
                onFilter={setRefineFilter}
                selected={refineSelected?.ticket ?? null}
                onSelect={selectRefineTicket}
                pane={
                  refinePane === null ? null : (
                    <RefinementPane
                      row={refinePane.row}
                      buttons={refinePane.actions}
                      menu={refinePane.menu}
                      pr={refinePane.pr}
                      ask={refinePane.ask}
                      onPress={press}
                      can={m.controls !== null}
                      actions={{
                        accept: acceptProposal,
                        dismiss: (proposal) => dismissFinding(proposal, '')
                      }}
                      accepting={state.controls.refineSending}
                      dismissing={state.controls.dismissing}
                      acceptNotes={state.controls.refineNotes}
                      dismissNotes={state.controls.dismissNotes}
                      onClose={closePane}
                    />
                  )
                }
              />
            </PageColumn>
          ) : surface === 'guard' ? (
            <PageColumn
              as="main"
              id="guard"
              className="guard-view"
              aria-labelledby="guard-title"
            >
              <GuardPage
                m={m}
                now={now}
                actions={guardActions}
                sending={state.controls.guardSending}
                notes={state.controls.guardNotes}
                area={guardArea}
                onSelect={selectGuardArea}
                pane={
                  guardArea === null ? null : (
                    <GuardAreaPane
                      m={m}
                      now={now}
                      area={guardArea}
                      actions={guardActions}
                      sending={state.controls.guardSending}
                      notes={state.controls.guardNotes}
                      onClose={closePane}
                    />
                  )
                }
              />
            </PageColumn>
          ) : surface === 'activity' ? (
            <PageColumn
              as="main"
              id="activity"
              aria-labelledby="activity-title"
            >
              <h1 id="activity-title" tabIndex={-1} className="sr-only">
                Activity
              </h1>
              <ActivityPage
                m={m}
                state={state}
                now={now}
                tab={state.ui.activityTab}
                onTab={(tab) => showActivity(tab, null, false)}
                onFilter={setActFilter}
                onNoticeFilter={setNoticeFilter}
                selected={state.ui.activityTicket}
                onSelect={selectActivityTicket}
                pane={ticketPane(state.ui.activityTicket)}
              />
            </PageColumn>
          ) : surface === 'database' ? (
            <main
              id="database"
              className="flex flex-col gap-3 md:gap-4"
              aria-labelledby="database-title"
            >
              <h1 id="database-title" tabIndex={-1} className="sr-only">
                Database
              </h1>
              <DatabasePage tenants={tenants} now={now} />
            </main>
          ) : surface === 'sites' ? (
            <PageColumn as="main" id="sites" aria-labelledby="sites-title">
              <h1 id="sites-title" tabIndex={-1} className="sr-only">
                Sites
              </h1>
              <SitesPage
                state={state}
                tenants={tenants}
                now={now}
                motions={motions}
                sentry={m.sentry}
                sentryClosed={m.sentryClosed}
                onTab={(tab) => showSites(tab, null, false)}
                onSelect={selectSite}
                onPress={press}
                onTriage={requestTriage}
                onCopy={copyText}
                pane={
                  deployRunView !== null ? (
                    <DeployRunPane
                      run={deployRunView}
                      apps={deployAppRows(state.data.deployAppResults, {
                        runId: deployRunView.runId,
                        attempt: deployRunView.attempt
                      })}
                      now={now}
                      onClose={closePane}
                    />
                  ) : sitePaneView === null ? null : (
                    <SitePane
                      pane={sitePaneView}
                      now={now}
                      platform={platform}
                      onClose={closePane}
                      onPress={press}
                      onDeploys={() => showSites('deploys', null, false)}
                    />
                  )
                }
              />
            </PageColumn>
          ) : surface === 'cinema' ? (
            <PageColumn as="main" id="cinema" aria-labelledby="cinema-title">
              <h1 id="cinema-title" tabIndex={-1} className="sr-only">
                Cinema
              </h1>
              <CinemaPage
                m={m}
                state={state}
                now={now}
                onSelect={selectCinemaCard}
                onPress={press}
              />
            </PageColumn>
          ) : surface === 'chat' ? (
            <PageColumn as="main" id="chat" aria-labelledby="chat-title">
              <h1 id="chat-title" tabIndex={-1} className="sr-only">
                Chat
              </h1>
              <ChatPage
                chat={chatNow(now, m)}
                now={now}
                onSelect={selectChatThread}
                onSend={sendChatMessage}
                onFile={(id) => void fileChatDraft(id)}
                onApply={(id) => void applyChatEdit(id)}
                onPress={(id) => void pressChatProposal(id)}
                onDismiss={dismissChatProposal}
                onClose={() => void closeChatThread()}
                onReopen={() => void reopenChatThread()}
                onLabel={labelChatThread}
                onSearch={searchChatMessages}
                prefill={frame.chatPrefill}
                onPrefilled={clearChatPrefill}
              />
            </PageColumn>
          ) : surface === 'tickets' ? (
            <PageColumn as="main" id="tickets" aria-labelledby="tickets-title">
              <h1 id="tickets-title" tabIndex={-1} className="sr-only">
                Tickets
              </h1>
              <TicketsPage
                pane={ticketPane(state.ui.ticketsTicket)}
                phoneList={() => (
                  <PhoneTickets
                    m={m}
                    details={state.details}
                    filter={state.ui.tree}
                    onFilter={setTreeFilter}
                    onSelect={selectTreeTicket}
                    done={state.data.done}
                    doneError={state.errors.get('list:done')}
                    onOlder={showOlderDone}
                    onRetryDone={() => loadDone(state.data.done?.windows ?? 1)}
                    threads={state.data.chatThreads ?? []}
                    onPress={press}
                  />
                )}
                tree={() => (
                  <QueueTree
                    m={m}
                    details={state.details}
                    now={now}
                    filter={state.ui.tree}
                    onFilter={setTreeFilter}
                    finishedOpen={state.ui.treeFinished}
                    onFinishedOpen={setTreeFinished}
                    onOpenAll={setTreeOpenAll}
                    open={state.ui.treeOpen}
                    onOpen={setTreeOpen}
                    selected={state.ui.ticketsTicket}
                    onSelect={selectTreeTicket}
                    done={state.data.done}
                    doneError={state.errors.get('list:done')}
                    onOlder={showOlderDone}
                    onRetryDone={() => loadDone(state.data.done?.windows ?? 1)}
                    threads={state.data.chatThreads ?? []}
                    onPress={press}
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
                        open={state.ui.reviewOpen}
                        onOpen={setReviewOpen}
                      />
                    }
                  />
                )}
              />
            </PageColumn>
          ) : surface === 'queue' ? (
            <PageColumn as="main" id="queue" aria-labelledby="queue-title">
              <h1 id="queue-title" tabIndex={-1} className="sr-only">
                Queue
              </h1>
              <QueuePage
                m={m}
                state={state}
                now={now}
                onTab={(tab) => showQueue(tab, null, false)}
                onSelect={selectTicket}
                onPrs={(ticket) => showQueue('prs', ticket, false)}
                onPress={press}
                onCopy={copyText}
                onSites={(tab) => showSites(tab, null, false)}
                waits={waits}
                loops={loops}
                pane={ticketPane(state.ui.queueTicket)}
                notReady={{
                  deck,
                  deckLoaded: state.data.deck !== null,
                  can: m.controls !== null,
                  readyStates,
                  sending: state.controls.deckSending,
                  notes: state.controls.deckNotes,
                  actions: notReadyActions,
                  threads: state.data.chatThreads ?? []
                }}
                onClose={closePane}
              />
            </PageColumn>
          ) : (
            <PageColumn as="main" id="agent" aria-labelledby="agent-title">
              <h1 id="agent-title" tabIndex={-1} className="sr-only">
                Agent
              </h1>
              <AgentPage
                m={m}
                state={state}
                now={now}
                onTab={(tab) => showAgent(tab, null, false)}
                onSelect={selectAgentItem}
                onFlight={() => showQueue('prs')}
                actions={healthActions}
                flow={{
                  onNeeds: () => showPage('overview'),
                  onTicket: (id) => openTicket(id),
                  onDismiss: dismissFinding
                }}
                frozen={Boolean(label)}
                problems={
                  problems || label ? (
                    <>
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
                          className="frozen-label font-mono text-xs font-medium tracking-widest text-muted-foreground"
                          id="frozen-label"
                        >
                          <FrozenLabel m={m} />
                        </h2>
                      ) : null}
                    </>
                  ) : null
                }
                pane={
                  runPaneView ? (
                    <RunPane
                      pane={runPaneView}
                      now={now}
                      onClose={closePane}
                      onTicket={(id) => openTicket(id)}
                    />
                  ) : hostPaneView ? (
                    <HostPane
                      pane={hostPaneView}
                      m={m}
                      now={now}
                      onClose={closePane}
                      onProblem={healthActions.problem}
                    />
                  ) : null
                }
              />
            </PageColumn>
          )}
        </div>
      </Shell>
      <SettingsFrame />
    </>
  );
};
