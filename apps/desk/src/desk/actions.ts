import { isTauri } from '@tauri-apps/api/core';
import { flushSync } from 'react-dom';

import { deskSha } from '../build-info';
import type { Adapter } from '../data';
import { LinearError, linearMessage } from '../linear';
import { platform } from '../platform';
import type { DeckPayload, IssueEventRow } from '../supabase';

import { type AskItem, askText } from './chat-pins';
import { type ChatModel, chatModel, createChatActions } from './chat-store';
import {
  type CommandArgs,
  CommandError,
  type CommandKind,
  type CommandReply,
  type CommandTarget,
  type Control,
  type ControlKind,
  type DoneSection,
  type PlatformCommandKind,
  type PrCommandKind,
  type Resendable,
  doneCommandKey,
  dropCommandKey,
  prCommandKey,
  sendCommand
} from './commands';
import type { Prefill } from './components/chat-composer';
import type { GuardActions } from './components/guard';
import type { HealthActions } from './components/health';
import type { ProblemActions } from './components/problems';
import type { SettingsOptions, SettingsTab } from './components/settings';
import { CONFIRM_MS, PANE_TITLE } from './constants';
import { deviceNow } from './device';
import { type Loader, createLoader } from './load';
import { macNotifier } from './mac-notices';
import { type ControlsModel, type Model, model } from './model';
import { writeLocalSeen } from './seen';
import {
  type ActivityTab,
  type ActivityTarget,
  type AgentTab,
  type AgentTarget,
  type Connection,
  type NoticeFilter,
  PAGE_TARGET,
  type QueueTab,
  type QueueTarget,
  type RefineFilter,
  type SitesTab,
  type SitesTarget,
  type TreeFilter,
  type View,
  activityOf,
  agentOf,
  cinemaOf,
  counterpartOf,
  createState,
  decideOf,
  emptyControls,
  guardOf,
  hashForDevice,
  hashOfActivity,
  hashOfAgent,
  hashOfCinema,
  hashOfDecide,
  hashOfGuard,
  hashOfQueue,
  hashOfRefinement,
  hashOfSentry,
  hashOfSites,
  hashOfTickets,
  hashOfView,
  landingOf,
  progressItemOf,
  queueOf,
  redirectOf,
  refinementOf,
  sentryOf,
  showsPage,
  sitesOf,
  ticketsOf,
  treeFilterOf,
  viewOf,
  viewOfQueue
} from './state';
import { createStore } from './store';
import {
  HOLD_RANGE,
  type HoldField,
  STEP_RANGE,
  type StepControl,
  holdRefusal,
  muteUntil
} from './view/controls';
import { BATCH_MAX, deckFromData } from './view/deck';
import { guardKey } from './view/guard';
import { canonicalId, isTicketId } from './view/ids';
import { recoverKey } from './view/needs-buttons';
import { type DiscardWord, reelOf, reelOrder } from './view/reel';
import { ACTIVITY_MARK } from './view/seen';
import type { SentryReason } from './view/sentry';

// This build, and whether it is the web desk the NUC serves rather than the Mac app: that
// decides which workflow's build main is compared with
const DESK = deskSha();
const WEB = !isTauri();

/** Everything the page shows and the viewer chose; survives a settings re-start */
export const store = createStore(createState());
const state = store.state;

/** The model of the state at a moment */
export const modelAt = (now: Date): Model => model(state, now, DESK, WEB);

const chatActions = createChatActions({
  state,
  render,
  host: () => modelAt(new Date()).controls?.host
});

/** The desk chat as the page draws it */
export const chatNow = (now: Date, m: Model): ChatModel =>
  chatModel(state, now.getTime(), undefined, {
    device: deviceNow(),
    reel: () => reelOrder(reelOf(m, state, now)),
    deck: () => deckFromData(m, state.data, state.ui.refineFilter, now).cards,
    sentry: { open: () => m.sentry, closed: () => m.sentryClosed }
  });

/** The chat's buttons: show a thread (null opens a new one), post a message, file a ticket draft, apply a ticket edit, press or dismiss a command proposal */
export const selectChatThread = chatActions.select;
export const sendChatMessage = chatActions.send;
export const fileChatDraft = chatActions.file;
export const applyChatEdit = chatActions.applyEdit;
export const pressChatProposal = chatActions.press;
export const dismissChatProposal = chatActions.dismiss;
export const closeChatThread = chatActions.close;
export const reopenChatThread = chatActions.reopen;
export const labelChatThread = chatActions.label;
export const searchChatMessages = chatActions.search;

let adapter: Adapter | null = null; // set by start()
let loader: Loader | null = null;
let labeller: ((ticket: string) => Promise<void>) | null = null; // set by setLabeller()
let settingsOpener: (() => void) | null = null; // set by setSettingsOpener()
/** A second press this soon after the first is a double-click, not a confirmation */
const DOUBLE_CLICK_MS = 300;

/** What the settings frame and the header show beyond the state */
export const frame = {
  /** The settings form, in a sheet of its own; it has no hash */
  settings: null as SettingsOptions | null,
  /** The settings form is drawn while it animates out */
  settingsShown: false,
  /** A new key per opening, so the form starts from the saved values */
  settingsForm: 0,
  /** The form was opened by the Settings button, not by the boot with no saved settings */
  settingsByUser: false,
  /** The tab the form opens on */
  settingsTab: 'connection' as SettingsTab,
  /** Refresh was pressed and nothing has changed since */
  refreshing: false,
  /** The ticket a link (`#/progress?item=COD-12`) asked the In progress page to show; the same `seq` count */
  progressItem: null as { id: string; seq: number } | null,
  /** The text a card's Ask or Sharpen asked the chat's message box to start with */
  chatPrefill: null as Prefill | null
};
let itemSeq = 0;
let chatPrefillSeq = 0;
/** Redraws the page after a change to the state */
function render(): void {
  frame.refreshing = false;
  store.notify();
}

// ---------- View ----------

/** The URL hash that names the page on show, its tab and its pane; nothing for the Overview */
function setHash(): void {
  const { view, queueTab, queueTicket } = state.ui;
  const { sitesTab, sitesKey, agentTab, agentId } = state.ui;
  const { sentryTicket, guardArea, activityTab, activityTicket } = state.ui;
  const { surface } = PAGE_TARGET[view];
  const hash =
    surface === 'queue'
      ? hashOfQueue({ tab: queueTab, ticket: queueTicket })
      : surface === 'cinema'
        ? hashOfCinema(state.ui.cinemaTicket)
        : surface === 'tickets'
          ? hashOfTickets(state.ui.ticketsTicket)
          : surface === 'refinement'
            ? hashOfRefinement(state.ui.refineTicket)
            : surface === 'sites'
              ? hashOfSites({ tab: sitesTab, key: sitesKey })
              : surface === 'agent'
                ? hashOfAgent({ tab: agentTab, id: agentId })
                : surface === 'sentry'
                  ? hashOfSentry(sentryTicket)
                  : surface === 'guard'
                    ? hashOfGuard(guardArea)
                    : surface === 'activity'
                      ? hashOfActivity({
                          tab: activityTab,
                          ticket: activityTicket
                        })
                      : surface === 'decide'
                        ? hashOfDecide(state.ui.notReadyTicket)
                        : hashOfView(view);
  try {
    window.history.replaceState(
      null,
      '',
      hash ? '#' + hash : window.location.pathname + window.location.search
    );
  } catch {
    // Some webviews refuse to change the URL
  }
}

const VIEW_KEY = 'aq-view';

/** Pages kept for the next visit; only Sites is restored, so the others clear it. The rest follow from a link */
const REMEMBERED: readonly View[] = ['overview', 'agent', 'sites'];

/** The tab and pane a Queue view opens on: Queue keeps its last tab */
const queueTargetOf = (): QueueTarget => ({
  tab: state.ui.queueTab,
  ticket: null
});

/**
 * Shows a page. The new page's title takes
 * focus, unless `focus` is false, or 'keep' for a click on the sidebar or the bottom bar, whose
 * row keeps it. The Queue page opens on `queue` when given, else on its default tab; the Sites
 * page on `sites` and the Agent page on `agent` when given, else on their last tab without a pane;
 * the Sentry, Guard, Refinement and Activity pages likewise on the pane `panes` names, and the
 * Cinema page on the card it names.
 */
export function showPage(
  view: View,
  focus: boolean | 'keep' = true,
  queue?: QueueTarget,
  sites?: SitesTarget,
  agent?: AgentTarget,
  panes: Panes = {}
): void {
  const device = deviceNow();
  // The Not ready deck: the phone's Decide page and the desktop's Queue tab stand in for each other
  if (view === 'decide' && !showsPage(view, device)) {
    if (showsPage('queue', device)) {
      showQueue('not-ready', panes.notReady ?? null, focus);
      return;
    }
  } else if (
    queue?.tab === 'not-ready' &&
    !showsPage(view, device) &&
    showsPage('decide', device)
  ) {
    showNotReady(queue.ticket, focus);
    return;
  }
  if (!showsPage(view, device)) {
    // A page this device doesn't show: a ticket's pane opens on Tickets, else its counterpart
    const ticket =
      queue?.ticket ??
      panes.activity?.ticket ??
      panes.sentry ??
      panes.refinement ??
      panes.cinema ??
      panes.notReady ??
      null;
    if (ticket && showsPage('tickets', device)) showTickets(ticket, focus);
    else showPage(counterpartOf(view, device), focus);
    return;
  }
  const page = PAGE_TARGET[view].surface;
  // An asked-for chat text is for the visit it was asked in
  if (page !== 'chat') {
    frame.chatPrefill = null;
    state.chat.pending = null;
  }
  if (page !== 'progress') frame.progressItem = null;
  if (page === 'sentry') {
    state.ui.sentryTicket = panes.sentry ?? null;
    if (panes.sentry) loadNote(panes.sentry);
  }
  if (page === 'guard') state.ui.guardArea = panes.guard ?? null;
  if (page === 'refinement') state.ui.refineTicket = panes.refinement ?? null;
  if (page === 'cinema') state.ui.cinemaTicket = panes.cinema ?? null;
  // A visit without a ticket keeps the card on show, so the hash names it
  if (page === 'decide' && panes.notReady)
    state.ui.notReadyTicket = panes.notReady;
  if (page === 'tickets') {
    state.ui.ticketsTicket = panes.tickets ?? null;
    if (panes.tickets) loadNote(panes.tickets);
    if (state.ui.tree.show === 'done' && state.data.done === null) loadDone(1);
  }
  if (page === 'activity') {
    const target = panes.activity ?? {
      tab: state.ui.activityTab,
      ticket: null
    };
    state.ui.activityTab = target.tab;
    state.ui.activityTicket = target.ticket;
    if (target.ticket) loadNote(target.ticket);
  }
  if (PAGE_TARGET[view].surface === 'queue') {
    const target = queue ?? queueTargetOf();
    state.ui.queueTab = target.tab;
    state.ui.queueTicket = target.ticket;
    view = viewOfQueue(target.tab);
    // The pane quotes the agent's latest comment, which no list carries
    if (target.ticket) loadNote(target.ticket);
  }
  if (PAGE_TARGET[view].surface === 'sites') {
    const target = sites ?? { tab: state.ui.sitesTab, key: null };
    state.ui.sitesTab = target.tab;
    state.ui.sitesKey = target.key;
  }
  if (PAGE_TARGET[view].surface === 'agent') {
    const target = agent ?? { tab: state.ui.agentTab, id: null };
    state.ui.agentTab = target.tab;
    // Only Runs and Hosts have panes: an id on another tab, from a hand-typed link, is dropped
    state.ui.agentId =
      target.tab === 'runs' || target.tab === 'hosts' ? target.id : null;
  }
  state.ui.view = view;
  if (REMEMBERED.includes(view))
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Storage is unavailable: the view lasts until the page closes
    }
  const { surface } = PAGE_TARGET[view];
  // A render is asynchronous: flushed here, the view's title exists before it takes focus
  flushSync(render);
  setHash();
  if (focus !== true) return;
  // The page's title, else its main region
  const target =
    document.getElementById(`${surface}-title`) ??
    document.querySelector<HTMLElement>('main');
  if (target && !target.hasAttribute('tabindex')) target.tabIndex = -1;
  target?.focus();
}

/** Shows a tab of the Queue page, with the pane of `ticket` beside it when given */
export function showQueue(
  tab: QueueTab,
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage(viewOfQueue(tab), focus, { tab, ticket });
}

/** Shows a tab of the Sites page, with the pane of `key` beside it when given */
export function showSites(
  tab: SitesTab,
  key: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('sites', focus, undefined, { tab, key });
}

/** Shows a tab of the Agent page, with the pane of the run or host `id` beside it when given */
export function showAgent(
  tab: AgentTab,
  id: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('agent', focus, undefined, undefined, { tab, id });
}

/** The panes of the Tickets, Sentry, Guard, Refinement and Activity pages and the card of the Cinema page `showPage` opens on */
type Panes = {
  tickets?: string;
  sentry?: string;
  guard?: string;
  refinement?: string;
  activity?: ActivityTarget;
  cinema?: string;
  notReady?: string;
};

/** Shows the Not ready deck (the phone's Decide page, the desktop's Queue tab), opening on the card of `ticket` when given, else on the card last shown */
export function showNotReady(
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('decide', focus, undefined, undefined, undefined, {
    notReady: ticket ?? undefined
  });
}

/** Puts a card on show on the Not ready page, or none for an empty deck, and replaces the hash so a reload stays on it */
export function selectNotReadyCard(ticket: string | null): void {
  if (state.ui.view !== 'decide') return;
  state.ui.notReadyTicket = ticket;
  setHash();
  render();
}

/** Shows the Tickets page, with the pane of `ticket` beside the tree when given */
export function showTickets(
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('tickets', focus, undefined, undefined, undefined, {
    tickets: ticket ?? undefined
  });
}

/** Shows the Cinema page, with the card of `ticket` on the stage when given */
export function showCinema(
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('cinema', focus, undefined, undefined, undefined, {
    cinema: ticket ?? undefined
  });
}

/** Shows the Sentry page, with the pane of `ticket` beside it when given */
export function showSentry(
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('sentry', focus, undefined, undefined, undefined, {
    sentry: ticket ?? undefined
  });
}

/** Shows the Guard page, with the pane of `area` beside it when given */
export function showGuard(
  area: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('guard', focus, undefined, undefined, undefined, {
    guard: area ?? undefined
  });
}

/** Shows the Refinement page, with the pane of `ticket` beside the table when given */
export function showRefinement(
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('refinement', focus, undefined, undefined, undefined, {
    refinement: ticket ?? undefined
  });
}

/** Shows a tab of the Activity page, with the pane of `ticket` beside it when given */
export function showActivity(
  tab: ActivityTab,
  ticket: string | null = null,
  focus: boolean | 'keep' = true
): void {
  showPage('activity', focus, undefined, undefined, undefined, {
    activity: { tab, ticket }
  });
}

/** Shows the Activity page filtered on one ticket */
export function showActivityFor(ticket: string): void {
  state.ui.actFilter = ticket;
  showActivity('activity');
}

/** Counts openExternal calls, so only the latest click's outcome reaches the banner */
let openSeq = 0;

/** Opens a link in the system browser; a refused one is named in the banner */
export function openExternal(href: string): void {
  if (href === '') return;
  const seq = ++openSeq;
  platform.openUrl(href).then(
    () => {
      if (seq !== openSeq || state.refusedOpen === null) return;
      state.refusedOpen = null;
      render();
    },
    (error: unknown) => {
      console.warn('The desk app could not open', href, error);
      if (seq !== openSeq) return;
      try {
        state.refusedOpen = new URL(href).host;
      } catch {
        state.refusedOpen = href;
      }
      render();
    }
  );
}

/** Sets the Activity tab's ticket filter, `all` or a ticket id */
export function setActFilter(ticket: string): void {
  state.ui.actFilter = ticket;
  render();
}

/** Sets the Notices tab's filter */
export function setNoticeFilter(filter: NoticeFilter): void {
  state.ui.noticeFilter = filter;
  render();
}

/** Whether the viewport holds the table and the pane side by side (Tailwind's xl) */
const wide = (): boolean => window.matchMedia('(min-width: 80rem)').matches;

/** Opens the pane of a ticket on the tab on show, or closes the pane with null; focus stays where it is, except that a narrow screen, where the pane replaces the table, moves it to the pane's heading */
export function selectTicket(ticket: string | null): void {
  showQueue(state.ui.queueTab, ticket, false);
  if (ticket !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Puts a card on the Cinema stage; focus stays where it is */
export function selectCinemaCard(ticket: string): void {
  showCinema(ticket, false);
}

/** Opens the pane of a site on the tab on show, or closes the pane with null; focus as `selectTicket` leaves it */
export function selectSite(key: string | null): void {
  showSites(state.ui.sitesTab, key, false);
  if (key !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Opens the pane of a run or host on the Agent tab on show, or closes the pane with null; focus as `selectTicket` leaves it */
export function selectAgentItem(id: string | null): void {
  showAgent(state.ui.agentTab, id, false);
  if (id !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Opens the pane of a ticket on the Tickets page, or closes it with null; focus as `selectTicket` leaves it */
export function selectTreeTicket(ticket: string | null): void {
  showTickets(ticket, false);
  if (ticket !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Opens the pane of a ticket on the Sentry page, or closes it with null; focus as `selectTicket` leaves it */
export function selectSentryTicket(ticket: string | null): void {
  showSentry(ticket, false);
  if (ticket !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Opens the pane of a ticket on the Refinement page, or closes it with null; focus as `selectTicket` leaves it */
export function selectRefineTicket(ticket: string | null): void {
  showRefinement(ticket, false);
  if (ticket !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Sets the Refinement table's filters */
export function setRefineFilter(filter: RefineFilter): void {
  state.ui.refineFilter = filter;
  render();
}

/** Opens the pane of an area on the Guard page, or closes it with null; focus as `selectTicket` leaves it */
export function selectGuardArea(area: string | null): void {
  showGuard(area, false);
  if (area !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Opens the pane of a ticket on the Activity tab on show, or closes it with null; focus as `selectTicket` leaves it */
export function selectActivityTicket(ticket: string | null): void {
  showActivity(state.ui.activityTab, ticket, false);
  if (ticket !== null && !wide()) document.getElementById(PANE_TITLE)?.focus();
}

/** Closes the pane of the Tickets, Sentry, Guard, Refinement or Activity page and gives focus back to its row, else to the page's title or tab strip */
function closeOtherPane(
  surface: 'tickets' | 'sentry' | 'guard' | 'refinement' | 'activity'
): void {
  const row =
    surface === 'tickets'
      ? state.ui.ticketsTicket && `#tree-row-${state.ui.ticketsTicket}`
      : surface === 'sentry'
        ? state.ui.sentryTicket && `#sentry-row-${state.ui.sentryTicket}`
        : surface === 'guard'
          ? state.ui.guardArea &&
            `[id="guard-row-${CSS.escape(state.ui.guardArea)}"]`
          : surface === 'refinement'
            ? state.ui.refineTicket && `#refine-row-${state.ui.refineTicket}`
            : state.ui.activityTicket &&
              `#activity [data-ticket="${state.ui.activityTicket}"]`;
  const fallback =
    surface === 'activity'
      ? `[data-tab="${state.ui.activityTab}"]`
      : `#${surface}-title`;
  if (surface === 'tickets') selectTreeTicket(null);
  else if (surface === 'sentry') selectSentryTicket(null);
  else if (surface === 'guard') selectGuardArea(null);
  else if (surface === 'refinement') selectRefineTicket(null);
  else selectActivityTicket(null);
  if (!row) return;
  (
    document.querySelector<HTMLElement>(row) ??
    document.querySelector<HTMLElement>(fallback)
  )?.focus();
}

/** Closes the pane of the Sites page and gives focus back to its row, else to the tab strip */
function closeSitePane(): void {
  const key = state.ui.sitesKey;
  selectSite(null);
  if (key === null) return;
  const tab = state.ui.sitesTab;
  const row = document.getElementById(`sites-row-${key}`);
  (row ?? document.querySelector<HTMLElement>(`[data-tab="${tab}"]`))?.focus();
}

/** Closes the pane of the Agent page and gives focus back to its row, else to the tab strip */
function closeAgentPane(): void {
  const id = state.ui.agentId;
  selectAgentItem(null);
  if (id === null) return;
  const tab = state.ui.agentTab;
  const row = document.getElementById(`agent-row-${id}`);
  (row ?? document.querySelector<HTMLElement>(`[data-tab="${tab}"]`))?.focus();
}

/** Closes the pane of the page on show and gives focus back to the row that opened it, else to the tab strip */
export function closePane(): void {
  const { surface } = PAGE_TARGET[state.ui.view];
  if (surface === 'sites') {
    closeSitePane();
    return;
  }
  if (surface === 'agent') {
    closeAgentPane();
    return;
  }
  if (
    surface === 'tickets' ||
    surface === 'sentry' ||
    surface === 'guard' ||
    surface === 'refinement' ||
    surface === 'activity'
  ) {
    closeOtherPane(surface);
    return;
  }
  const ticket = state.ui.queueTicket;
  selectTicket(null);
  if (ticket === null) return;
  const tab = state.ui.queueTab;
  const row = document.getElementById(`queue-row-${ticket}`);
  (row ?? document.querySelector<HTMLElement>(`[data-tab="${tab}"]`))?.focus();
}

/** Reads the agent's latest comment on a ticket, for its pane; Retry calls it again */
export function loadNote(ticket: string): void {
  void loader?.loadNote(ticket);
}

// ---------- Sheet ----------

export function closeSettings(): void {
  frame.settings = null;
  render();
}

/** Once the settings form has animated out: focus goes back to the Settings button, or to More where the sidebar is folded away */
export function settingsClosed(): void {
  frame.settingsShown = false;
  frame.settingsByUser = false;
  frame.settingsTab = 'connection';
  (
    document.getElementById('settings') ??
    document.querySelector<HTMLElement>('[data-tab="more"]')
  )?.focus();
}

/** Opens the settings form in its sheet */
export function openSettings(options: SettingsOptions): void {
  frame.settings = options;
  frame.settingsShown = true;
  frame.settingsForm += 1;
  render();
}

/** Sets what the header's Settings button opens */
export function setSettingsOpener(fn: (() => void) | null): void {
  settingsOpener = fn;
}

export function clickSettings(): void {
  // A tap before boot sets the opener opens nothing, so it marks nothing either
  if (!settingsOpener) return;
  frame.settingsByUser = true;
  frame.settingsTab = 'connection';
  settingsOpener();
}

/** Opens the settings form on its Notifications tab */
export function openNotificationSettings(): void {
  if (!settingsOpener) return;
  frame.settingsByUser = true;
  frame.settingsTab = 'notifications';
  settingsOpener();
}

/** Opens the ticket's pane on the Tickets page when it is on show, else on the Queue page, on the tab on show there, else All open */
export function openTicket(id: string, focus = true): void {
  if (frame.settings) return;
  const { surface } = PAGE_TARGET[state.ui.view];
  if (surface === 'tickets') showTickets(id, false);
  else showQueue(surface === 'queue' ? state.ui.queueTab : 'all', id, false);
  // Opened from search or another page, focus goes to the ticket, not the Queue heading
  if (focus) document.getElementById(PANE_TITLE)?.focus();
}

/** The view kept for this device, when it is Sites (stored as `platform` before the pages); the Overview is the default anyway */
function rememberedView(): 'sites' | null {
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    return kept === 'sites' || kept === 'platform' ? 'sites' : null;
  } catch {
    return null;
  }
}

/** Opens what the URL hash names at start, an old sheet hash through the route that took its place and a page this device doesn't show through its counterpart, without taking focus; with none, the view kept last, else the device's landing page */
export function openStartHash(): void {
  const raw = (window.location.hash || '').slice(1);
  const device = deviceNow();
  const asked = redirectOf(raw);
  const startHash = hashForDevice(asked, device);
  // Sent to a counterpart: the Overview's empty hash names it, not the remembered view
  const moved = startHash !== asked || asked !== raw;
  const queue = queueOf(startHash);
  const cinema = cinemaOf(startHash);
  const tickets = ticketsOf(startHash);
  const sites = sitesOf(startHash);
  const agent = agentOf(startHash);
  const sentry = sentryOf(startHash);
  const guard = guardOf(startHash);
  const refinement = refinementOf(startHash);
  const notReady = decideOf(startHash);
  const activity = activityOf(startHash);
  const view = viewOf(startHash);
  const progressItem = progressItemOf(startHash);
  frame.progressItem = progressItem
    ? { id: progressItem, seq: (itemSeq += 1) }
    : null;
  if (queue) showQueue(queue.tab, queue.ticket, false);
  else if (cinema !== undefined) showCinema(cinema, false);
  else if (tickets !== undefined) showTickets(tickets, false);
  else if (sites) showSites(sites.tab, sites.key, false);
  else if (agent) showAgent(agent.tab, agent.id, false);
  else if (sentry !== undefined) showSentry(sentry, false);
  else if (guard !== undefined) showGuard(guard, false);
  else if (refinement !== undefined) showRefinement(refinement, false);
  else if (notReady !== undefined) showNotReady(notReady, false);
  else if (activity) showActivity(activity.tab, activity.ticket, false);
  else if (view) showPage(view, false);
  else {
    // The old Ticket sheet's `ticket/<COD-n>` opens the ticket's pane
    const id = startHash.startsWith('ticket/') ? startHash.slice(7) : '';
    const ticket = isTicketId(id) ? id : canonicalId(id);
    if (ticket) showQueue('all', ticket, false);
    else if (!moved && rememberedView()) showPage('sites', false);
    else showPage(landingOf(), false);
  }
}

/** Once the window crosses the phone breakpoint: the page on show, through its counterpart (a ticket's pane through Tickets) when the device no longer shows it, without taking focus */
export function deviceChanged(): void {
  const { view, queueTab, queueTicket, activityTab, activityTicket } = state.ui;
  if (showsPage(view, deviceNow())) {
    render();
    return;
  }
  const { surface } = PAGE_TARGET[view];
  // Read from the state, not the URL, which a webview may have refused to change
  if (surface === 'queue') showQueue(queueTab, queueTicket, false);
  else if (surface === 'activity')
    showActivity(activityTab, activityTicket, false);
  else if (surface === 'sentry') showSentry(state.ui.sentryTicket, false);
  else if (surface === 'refinement')
    showRefinement(state.ui.refineTicket, false);
  else if (surface === 'cinema') showCinema(state.ui.cinemaTicket, false);
  else if (surface === 'decide') showNotReady(state.ui.notReadyTicket, false);
  else showPage(view, false);
}

/** Opens a desk url, `#/progress?item=COD-12` or the hash alone: a push's click, from the service worker or a hash change */
export function openDeskUrl(url: string): void {
  const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
  if (hash.length < 2) return;
  try {
    window.history.replaceState(null, '', hash);
  } catch {
    // Some webviews refuse to change the URL
  }
  openStartHash();
}

const reducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Selects a node's text, for the copy a blocked clipboard leaves to the viewer */
function selectText(node: Node): void {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Copies text, or selects the node that shows it when the clipboard is blocked */
export function copyText(text: string, shown: HTMLElement): void {
  if (!navigator.clipboard) {
    selectText(shown);
    return;
  }
  navigator.clipboard.writeText(text).catch(() => selectText(shown));
}

function copyRow(raw: HTMLElement): void {
  copyText(raw.textContent ?? '', raw);
}

/** The controls as the model sees them now; null when the desk cannot send */
function controlsNow(): ControlsModel | null {
  return state.controls.target ? modelAt(new Date()).controls : null;
}

// The controls' actions, shared by the Agent page's header and its Scheduler tab

export function pauseQueue(kind: 'pause' | 'resume'): void {
  const m = controlsNow();
  if (m) sendControl('pause', m.host, kind);
}

export function runNow(): void {
  const m = controlsNow();
  if (m) sendControl('run', m.host, 'run');
}

/** The command each stepper sends */
const STEP_KIND = {
  limit: 'limit'
} as const satisfies Record<StepControl, ControlKind>;

/** Moves a stepper's draft within its range */
function stepDraft(control: StepControl, delta: number): void {
  const m = controlsNow();
  if (!m) return;
  const range = STEP_RANGE[control];
  const next = (m[control].draft ?? 0) + delta;
  state.controls.drafts[control] = Math.min(
    range.max,
    Math.max(range.min, next)
  );
  render();
}

function applyDraft(control: StepControl): void {
  const m = controlsNow();
  const draft = m?.[control].draft ?? null;
  if (m && draft !== null)
    sendControl(control, m.host, STEP_KIND[control], { value: draft });
}

/** Moves one of the usage hold's drafts within its range */
function stepHold(field: HoldField, delta: number): void {
  const m = controlsNow();
  if (!m) return;
  state.controls.holdDrafts[field] = Math.min(
    HOLD_RANGE.max,
    Math.max(HOLD_RANGE.min, m.hold.draft[field] + delta)
  );
  render();
}

/** Sends both thresholds; a pair the scheduler would refuse stays on the page */
function applyHold(): void {
  const m = controlsNow();
  if (!m || holdRefusal(m.hold.draft) !== null) return;
  sendControl('plan-hold', m.host, 'plan-hold', m.hold.draft);
}

/** Mutes Slack until the next 08:00, or lifts the mute; the host's level stays as it is */
export function muteSlack(on: boolean): void {
  const m = controlsNow();
  const level = m?.notify.current?.level;
  if (!m || level === undefined) return;
  sendControl('notify', m.host, 'notify', {
    level,
    muteUntil: on ? muteUntil(new Date()) : null
  });
}

/** Scrolls to a problem's card on Agent */
function showProblem(id: string): void {
  if (PAGE_TARGET[state.ui.view].surface !== 'agent') showPage('agent', false);
  const card = document.getElementById(id);
  card?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
  card?.focus({ preventScroll: true });
}

/** What the controls and health checks on the Agent page do */
export const healthActions: HealthActions = {
  problem: showProblem,
  tab: (tab) => showAgent(tab),
  pause: pauseQueue,
  run: runNow,
  step: stepDraft,
  apply: applyDraft,
  hold: { step: stepHold, apply: applyHold },
  notifications: openNotificationSettings
};

/**
 * Sends one guard request (a hold added or removed, an area's level, a suggestion declined); true
 * when the function took it. Realtime then delivers the rows, and the page shows them at once
 * meanwhile.
 */
async function sendGuard(
  args: CommandArgs &
    ({ op: NonNullable<CommandArgs['op']> } | { op?: never; id: number }),
  key: string
): Promise<boolean> {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.guardSending.has(key)) return false;
  c.guardSending.add(key);
  c.guardNotes.delete(key);
  render();
  try {
    const reply = await sendCommand(
      c.target,
      host,
      args.op ? 'guard' : 'guard-decline',
      args
    );
    if (reply.status === 'refused') {
      c.guardNotes.set(key, reply.note ?? 'refused');
      return false;
    }
    const rows = state.data.guard;
    if (rows) {
      const at = new Date().toISOString();
      state.data.guard =
        !args.op && args.id !== undefined
          ? {
              ...rows,
              suggestions: rows.suggestions.map((s) =>
                s.id === args.id ? { ...s, declined_at: at, actor: 'desk' } : s
              )
            }
          : args.op === 'hold-add' && args.glob && args.reason
            ? {
                ...rows,
                holds: [
                  ...rows.holds.filter((h) => h.glob !== args.glob),
                  { glob: args.glob, reason: args.reason, actor: 'desk', at }
                ]
              }
            : args.op === 'hold-remove'
              ? {
                  ...rows,
                  holds: rows.holds.filter((h) => h.glob !== args.glob)
                }
              : args.op === 'area' && args.area && args.level
                ? {
                    ...rows,
                    areas: [
                      ...rows.areas.filter((a) => a.area !== args.area),
                      {
                        area: args.area,
                        level: args.level,
                        actor: 'desk',
                        at
                      }
                    ]
                  }
                : rows;
    }
    return true;
  } catch (error) {
    c.guardNotes.set(
      key,
      error instanceof CommandError ? error.message : 'The command failed.'
    );
    return false;
  } finally {
    c.guardSending.delete(key);
    render();
  }
}

/** What the Guard page's buttons do; the limit stepper is the Agent health view's own */
export const guardActions: GuardActions = {
  holdAdd: (glob, reason) =>
    sendGuard({ op: 'hold-add', glob, reason }, guardKey('hold-add')),
  holdRemove: (glob) =>
    sendGuard({ op: 'hold-remove', glob }, guardKey('hold-remove', glob)),
  area: (area, level) =>
    sendGuard({ op: 'area', area, level }, guardKey('area', area)),
  // The area's own key, so the toggle and every suggestion for the area wait for it
  accept: (s) =>
    sendGuard(
      { op: 'area', area: s.area, level: s.level },
      guardKey('area', s.area)
    ),
  decline: (id) => sendGuard({ id }, guardKey('suggest-decline', String(id))),
  step: stepDraft,
  apply: applyDraft
};

/** The abandon button: the first press asks to confirm, the second marks the run abandoned */
function abandonRun(): void {
  const c = state.controls;
  const m = controlsNow();
  if (!m) return;
  if (!m.confirming)
    c.confirm = { until: Date.now() + CONFIRM_MS, session: m.session };
  else {
    c.confirm = null;
    sendControl(
      'abandon',
      m.host,
      'abandon',
      m.session === null ? {} : { session: m.session }
    );
  }
  render();
}

/** What the alert's link and the problem cards' buttons do */
export const problemActions: ProblemActions = {
  seeProblems: () => {
    // The alert shows on the other views too, where the problems are hidden: only Agent draws them
    if (PAGE_TARGET[state.ui.view].surface !== 'agent')
      showPage('agent', false);
    document.getElementById('problems')?.scrollIntoView({
      behavior: reducedMotion() ? 'auto' : 'smooth'
    });
  },
  reconnect: () => void adapter?.reconnect(),
  reload: () => window.location.reload(),
  copyRow,
  health: () => showAgent('hosts'),
  abandon: abandonRun
};

/** A Snooze or Wake click on a waiting row: `snooze` says what to snooze it on, null wakes it */
export function clickSnooze(
  ticket: string,
  snooze: { kind: string; eventAt: string | null } | null
): void {
  const host = modelAt(new Date()).controls?.host;
  if (!state.controls.target || !host) return;
  sendSnooze(ticket, host, snooze);
}

/** A Label click: the first asks to confirm, a deliberate second one sends */
export function clickLabel(ticket: string): void {
  const c = state.controls;
  if (!labeller || c.labelling.has(ticket)) return;
  const asked = c.labelConfirm.get(ticket);
  // A double-click is not a confirmation: the second press has to be deliberate
  if (asked !== undefined && Date.now() - asked < DOUBLE_CLICK_MS) return;
  if (asked === undefined || Date.now() - asked >= CONFIRM_MS) {
    const askedAt = Date.now();
    c.labelConfirm.set(ticket, askedAt);
    c.labelNotes.delete(ticket);
    render();
    // Nothing else redraws the row when this confirmation lapses; one that was consumed or
    // renewed meanwhile is left alone
    setTimeout(() => {
      if (c.labelConfirm.get(ticket) !== askedAt) return;
      c.labelConfirm.delete(ticket);
      render();
    }, CONFIRM_MS + 50);
    return;
  }
  c.labelConfirm.delete(ticket);
  c.labelling.add(ticket);
  render();
  labeller(ticket)
    .then(() => {
      c.labelled.set(ticket, Date.now());
    })
    .catch((error: unknown) => {
      c.labelNotes.set(
        ticket,
        error instanceof LinearError
          ? linearMessage(error)
          : error instanceof Error
            ? error.message
            : 'The label failed.'
      );
    })
    .finally(() => {
      c.labelling.delete(ticket);
      render();
    });
}

/** A Copilot review or Merge click: a merge asks to confirm first */
export function clickPr(
  ticket: string,
  kind: PrCommandKind,
  host: string,
  pr: number
): void {
  const c = state.controls;
  if (!c.target) return;
  const key = prCommandKey(ticket, pr, kind);
  if (c.prSending.has(key)) return;
  if (kind === 'merge') {
    const asked = c.mergeConfirm.get(ticket);
    // A double-click is not a confirmation: the second press has to be deliberate
    if (asked !== undefined && Date.now() - asked < DOUBLE_CLICK_MS) return;
    if (asked === undefined || Date.now() - asked >= CONFIRM_MS) {
      const askedAt = Date.now();
      c.mergeConfirm.set(ticket, askedAt);
      c.prNotes.delete(key);
      render();
      // Nothing else redraws the row when this confirmation lapses; one that was consumed or
      // renewed meanwhile is left alone
      setTimeout(() => {
        if (c.mergeConfirm.get(ticket) !== askedAt) return;
        c.mergeConfirm.delete(ticket);
        render();
      }, CONFIRM_MS + 50);
      return;
    }
    c.mergeConfirm.delete(ticket);
  }
  sendPr(ticket, kind, host, pr);
}

const TREE_OPEN_KEY = 'aq-tree-open';

/** Reads the Done tickets of the last `windows` Done windows, for the Done view */
export function loadDone(windows: number): void {
  void loader?.loadDone(windows);
}

/** Reads one Done window further back; the list on screen stays while it loads */
export function showOlderDone(): void {
  loadDone((state.data.done?.windows ?? 1) + 1);
}

/** Sets the Ticket tree's filters, kept for the next visit */
export function setTreeFilter(tree: TreeFilter): void {
  state.ui.tree = tree;
  if (tree.show === 'done' && state.data.done === null) loadDone(1);
  try {
    localStorage.setItem('aq-tree', JSON.stringify(tree));
  } catch {
    // Storage is unavailable: the filters last until the page closes
  }
  render();
}

/** Opens or closes a root's sub-issues by hand, kept for the next visit */
export function setTreeOpen(ticket: string, open: boolean): void {
  setTreeOpenAll([ticket], open);
}

/** Opens or closes the Review panel on the Tickets page */
export function setReviewOpen(open: boolean): void {
  state.ui.reviewOpen = open;
  render();
}

/** Shows or hides one parent's finished sub-issues */
export function setTreeFinished(ticket: string, show: boolean): void {
  state.ui.treeFinished = { ...state.ui.treeFinished, [ticket]: show };
  render();
}

/** Opens or closes the sub-issues of every given root at once, kept for the next visit */
export function setTreeOpenAll(
  tickets: readonly string[],
  open: boolean
): void {
  state.ui.treeOpen = {
    ...state.ui.treeOpen,
    ...Object.fromEntries(tickets.map((t) => [t, open]))
  };
  try {
    localStorage.setItem(TREE_OPEN_KEY, JSON.stringify(state.ui.treeOpen));
  } catch {
    // Storage is unavailable: the choice lasts until the page closes
  }
  render();
}

// ---------- Load ----------

export function refresh(): void {
  if (!loader) return;
  frame.refreshing = true;
  store.notify();
  void loader.refresh();
}

try {
  const t: unknown = JSON.parse(localStorage.getItem('aq-tree') ?? 'null');
  state.ui.tree = treeFilterOf(t) ?? state.ui.tree;
  const o: unknown = JSON.parse(localStorage.getItem(TREE_OPEN_KEY) ?? 'null');
  if (typeof o === 'object' && o !== null)
    state.ui.treeOpen = Object.fromEntries(
      Object.entries(o).filter(
        (e): e is [string, boolean] => typeof e[1] === 'boolean'
      )
    );
} catch {
  // Storage is unavailable or holds junk: the filters start at their default
}

/** Records the Realtime channel's health for the model's problems and health checks */
export function setConnection(
  live: boolean,
  connection: Omit<Connection, 'live' | 'lastIssue'>
): void {
  state.data.connection = { ...state.data.connection, live, ...connection };
  render();
}

/** Records the newest issue event, the pulse's Linear side */
export function setLastIssue(row: IssueEventRow): void {
  state.data.connection = { ...state.data.connection, lastIssue: row };
  render();
}

/** Starts the page on a data adapter; called again with a new one when the settings change */
export function start(next: Adapter | null): void {
  adapter = next;
  loader?.stop();
  loader = next
    ? createLoader({
        adapter: next,
        state,
        render,
        onChatThreads: chatActions.sync,
        onNotices: macNotifier.onNotices
      })
    : null;
  loader?.watchAll();
  // A deep link opened its pane before there was a loader to read the note; the Cinema stage draws no pane
  const surface = PAGE_TARGET[state.ui.view].surface;
  const open =
    surface === 'queue'
      ? state.ui.queueTicket
      : surface === 'tickets'
        ? state.ui.ticketsTicket
        : surface === 'sentry'
          ? state.ui.sentryTicket
          : surface === 'activity'
            ? state.ui.activityTicket
            : null;
  if (open !== null && !state.agentNotes.has(open)) loadNote(open);
  // A read the replaced loader left half way is never answered
  if (surface === 'tickets' && state.ui.tree.show === 'done')
    loadDone(state.data.done?.windows ?? 1);
  render();
}

/** Turns the controls on with a target, or off with null; the token never reaches the model */
export function setControls(target: CommandTarget | null): void {
  state.controls = emptyControls(target);
  render();
  // A thread chosen before the token came reads its events now
  chatActions.sync();
}

/** Sets what a confirmed Label click calls; the buttons themselves show with the controls */
export function setLabeller(fn: (ticket: string) => Promise<void>): void {
  labeller = fn;
  render();
}

/** Snoozes a waiting row until it changes, or wakes it; the row moves at once, Realtime then confirms */
function sendSnooze(
  ticket: string,
  host: string,
  snooze: { kind: string; eventAt: string | null } | null
): void {
  const c = state.controls;
  if (!c.target || c.snoozing.has(ticket)) return;
  c.snoozing.add(ticket);
  c.snoozeNotes.delete(ticket);
  render();
  const sent = snooze
    ? sendCommand(c.target, host, 'snooze', { ticket, ...snooze })
    : sendCommand(c.target, host, 'wake', { ticket });
  sent
    .then((reply) => {
      if (reply.status === 'refused') {
        c.snoozeNotes.set(ticket, reply.note ?? 'refused');
        return;
      }
      const rest = (state.data.snoozes ?? []).filter(
        (s) => s.ticket !== ticket
      );
      state.data.snoozes = snooze
        ? [
            ...rest,
            {
              ticket,
              kind: snooze.kind,
              event_at: snooze.eventAt,
              at: new Date().toISOString(),
              actor: 'desk'
            }
          ]
        : rest;
    })
    .catch((error: unknown) => {
      c.snoozeNotes.set(
        ticket,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.snoozing.delete(ticket);
      render();
    });
}

/** Asks a host's scheduler to request Copilot's review of a ticket's PR or to merge it; its answer, a note if it refused, then shows beside the button */
function sendPr(
  ticket: string,
  kind: PrCommandKind,
  host: string,
  pr: number
): void {
  const c = state.controls;
  if (!c.target) return;
  const key = prCommandKey(ticket, pr, kind);
  c.prSending.add(key);
  c.prNotes.delete(key);
  render();
  sendCommand(c.target, host, kind, { ticket, pr })
    .then((reply) => {
      if (reply.status === 'refused')
        c.prNotes.set(key, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the button does not flicker back
      const stored = state.data.deskCommands;
      if (stored && !stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind,
            args: { ticket, pr },
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      c.prNotes.set(
        key,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.prSending.delete(key);
      render();
    });
}

/**
 * Sends a tenant's restart or gate command to `host`. The reply stands in for its row until
 * Realtime delivers it, so the pane shows it at once; a failure that stored no row throws.
 */
export async function sendPlatform(
  host: string,
  kind: PlatformCommandKind,
  args: CommandArgs
): Promise<CommandReply> {
  const target = state.controls.target;
  if (!target) throw new CommandError('unauthorized', 'No control token.');
  const reply = await sendCommand(target, host, kind, args);
  const stored = state.data.deskCommands;
  if (stored && !stored.some((row) => row.id === reply.id)) {
    const at = new Date().toISOString();
    state.data.deskCommands = [
      ...stored,
      {
        id: reply.id,
        at,
        host,
        kind,
        args,
        actor: 'desk',
        status: reply.status,
        applied_at: reply.status === 'pending' ? null : at,
        note: reply.note
      }
    ];
  }
  render();
  return reply;
}

/** Asks the host's scheduler for a review run; its answer, a note if it refused, then shows beside the button */
export function reviewNow(): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.reviewing) return;
  c.reviewing = true;
  c.reviewNote = null;
  render();
  sendCommand(c.target, host, 'review')
    .then((reply) => {
      if (reply.status === 'refused') c.reviewNote = reply.note ?? 'refused';
    })
    .catch((error: unknown) => {
      c.reviewNote =
        error instanceof CommandError ? error.message : 'The command failed.';
    })
    .finally(() => {
      c.reviewing = false;
      render();
    });
}

/** Dismisses a finding for good; it leaves the tree and the pane at once, Realtime then confirms */
export function dismissFinding(finding: string, note: string): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.dismissing.has(finding)) return;
  const trimmed = note.trim();
  c.dismissing.add(finding);
  c.dismissNotes.delete(finding);
  render();
  sendCommand(c.target, host, 'dismiss', {
    finding,
    ...(trimmed ? { note: trimmed } : {})
  })
    .then((reply) => {
      if (reply.status === 'refused') {
        c.dismissNotes.set(finding, reply.note ?? 'refused');
        return;
      }
      const rest = (state.data.dismissals ?? []).filter(
        (d) => d.finding_id !== finding
      );
      state.data.dismissals = [
        ...rest,
        {
          finding_id: finding,
          at: new Date().toISOString(),
          actor: 'desk',
          note: trimmed || null
        }
      ];
    })
    .catch((error: unknown) => {
      c.dismissNotes.set(
        finding,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.dismissing.delete(finding);
      render();
    });
}

/** Accepts a refinement proposal. It reads as pending at once: the NUC's refine_pass applies a cancel, merge or re-parent in Linear, and drafts a rewrite or split on the ticket for his yes there. Realtime then confirms */
export function acceptProposal(
  proposal: string,
  _ticket: string,
  action: string
): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.refineSending.has(proposal)) return;
  c.refineSending.add(proposal);
  c.refineNotes.delete(proposal);
  render();
  sendCommand(c.target, host, 'refine-accept', { finding: proposal })
    .then((reply) => {
      if (reply.status === 'refused') {
        c.refineNotes.set(proposal, reply.note ?? 'refused');
        return;
      }
      const data = state.data.refinement;
      if (data)
        state.data.refinement = {
          ...data,
          accepts: [
            {
              finding_id: proposal,
              at: new Date().toISOString(),
              actor: 'desk',
              action,
              target: null,
              state: 'pending',
              note: null,
              drafted_at: null,
              claimed_at: null
            },
            ...data.accepts.filter((a) => a.finding_id !== proposal)
          ]
        };
    })
    .catch((error: unknown) => {
      c.refineNotes.set(
        proposal,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.refineSending.delete(proposal);
      render();
    });
}

/** Dismisses a gap until it closes; it leaves the Gaps group and every gap count at once, Realtime then confirms */
export function dismissGap(gap: string, note: string): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.gapDismissing.has(gap)) return;
  const trimmed = note.trim();
  c.gapDismissing.add(gap);
  c.gapDismissNotes.delete(gap);
  render();
  sendCommand(c.target, host, 'gap-dismiss', {
    gap,
    ...(trimmed ? { note: trimmed } : {})
  })
    .then((reply) => {
      if (reply.status === 'refused') {
        c.gapDismissNotes.set(gap, reply.note ?? 'refused');
        return;
      }
      const rest = (state.data.gapDismissals ?? []).filter(
        (d) => d.gap_id !== gap
      );
      state.data.gapDismissals = [
        {
          gap_id: gap,
          at: new Date().toISOString(),
          actor: 'desk',
          note: trimmed || null
        },
        ...rest
      ];
    })
    .catch((error: unknown) => {
      c.gapDismissNotes.set(
        gap,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.gapDismissing.delete(gap);
      render();
    });
}

/** Brings a dismissed gap back; it returns to the Gaps group and every gap count at once, Realtime then confirms */
export function restoreGap(gap: string): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.gapDismissing.has(gap)) return;
  c.gapDismissing.add(gap);
  c.gapDismissNotes.delete(gap);
  render();
  sendCommand(c.target, host, 'gap-restore', { gap })
    .then((reply) => {
      if (reply.status === 'refused') {
        c.gapDismissNotes.set(gap, reply.note ?? 'refused');
        return;
      }
      state.data.gapDismissals = (state.data.gapDismissals ?? []).filter(
        (d) => d.gap_id !== gap
      );
    })
    .catch((error: unknown) => {
      c.gapDismissNotes.set(
        gap,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.gapDismissing.delete(gap);
      render();
    });
}

/** Moves the Activity mark to `at`: through the desk's command with a control token, else into this device's storage; a command that fails falls back to storage, so the badge clears either way */
export function sendSeen(at: string): void {
  const c = state.controls;
  if (!c.target) {
    writeLocalSeen(at);
    return;
  }
  // With a token but no host yet, send nothing: a mark kept in storage would stop this device from ever moving the shared one
  const host = modelAt(new Date()).controls?.host;
  if (!host) return;
  sendCommand(c.target, host, 'seen', { key: ACTIVITY_MARK, at })
    .then((reply) => {
      if (reply.status === 'refused') {
        writeLocalSeen(at);
        return;
      }
      // Stands in for the row until Realtime delivers it
      state.data.deskMarks = [
        ...(state.data.deskMarks ?? []).filter((r) => r.key !== ACTIVITY_MARK),
        { key: ACTIVITY_MARK, at }
      ];
      render();
    })
    .catch(() => writeLocalSeen(at));
}

/** Asks the host's scheduler to strike an open hand-off or Apply list line of a merged ticket; its answer, a note if it refused, then shows beside the line */
export function dropItem(ticket: string, item: string, note: string): void {
  const text = item.trim();
  const trimmed = note.trim();
  sendItem('drop', ticket, text, {
    ticket,
    item: text,
    note: trimmed || null
  });
}

/** Asks the host's scheduler to tick an open hand-off line, one due before the merge included; its answer, a note if it refused, then shows beside the line */
export function doneItem(
  ticket: string,
  item: string,
  section: DoneSection
): void {
  const text = item.trim();
  sendItem('done', ticket, text, { ticket, item: text, section }, section);
}

/** Sends a drop or done for one line and keeps its in-flight flag and refusal note under the line's key */
function sendItem(
  kind: 'drop' | 'done',
  ticket: string,
  text: string,
  args: CommandArgs,
  section: DoneSection = 'handoff'
): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || !text) return;
  const drop = kind === 'drop';
  const key = drop
    ? dropCommandKey(ticket, text)
    : doneCommandKey(ticket, text, section);
  const sending = drop ? c.dropSending : c.doneSending;
  const notes = drop ? c.dropNotes : c.doneNotes;
  if (sending.has(key)) return;
  sending.add(key);
  notes.delete(key);
  render();
  sendCommand(c.target, host, kind, args)
    .then((reply) => {
      if (reply.status === 'refused') notes.set(key, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the button does not flicker back
      const stored = state.data.deskCommands;
      if (stored && !stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind,
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      notes.set(
        key,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      sending.delete(key);
      render();
    });
}

/** Asks `host`'s scheduler to retry a ticket's stopped apply list from its refused item (dry run first) */
export function retryApply(ticket: string, host: string): void {
  sendRecover(recoverKey('retry', ticket), host, 'apply-retry', { ticket });
}

/** Posts a refused command again, as a new row, to the host it went to; the loop closes once the new row is pending */
export function resendCommand(
  id: number,
  host: string,
  kind: Resendable,
  args: CommandArgs
): void {
  sendRecover(recoverKey('resend', id), host, kind, args);
}

/** Hides a refused command from the desk; the function applies it at once */
export function dismissCommand(id: number, host: string): void {
  sendRecover(recoverKey('dismiss', id), host, 'command-dismiss', {
    command: id
  });
}

/** Sends a Retry apply, Resend or Dismiss and keeps its in-flight flag and refusal note under `key` */
function sendRecover(
  key: string,
  host: string,
  kind: CommandKind,
  args: CommandArgs
): void {
  const c = state.controls;
  if (!c.target || c.recoverSending.has(key)) return;
  c.recoverSending.add(key);
  c.recoverNotes.delete(key);
  render();
  sendCommand(c.target, host, kind, args)
    .then((reply) => {
      if (reply.status === 'refused')
        c.recoverNotes.set(key, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the loop closes at once
      const stored = state.data.deskCommands;
      if (stored && !stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind,
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      c.recoverNotes.set(
        key,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.recoverSending.delete(key);
      render();
    });
}

/** Asks the host's scheduler to triage a Sentry issue into a ticket; its answer, a note if it refused, then shows beside the button */
export function requestTriage(shortId: string): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || !shortId || c.triageSending.has(shortId)) return;
  const args: CommandArgs = { shortId };
  c.triageSending.add(shortId);
  c.triageNotes.delete(shortId);
  render();
  sendCommand(c.target, host, 'triage', args)
    .then((reply) => {
      if (reply.status === 'refused')
        c.triageNotes.set(shortId, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the button does not flicker back
      const stored = state.data.deskCommands;
      if (stored && !stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind: 'triage',
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      c.triageNotes.set(
        shortId,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.triageSending.delete(shortId);
      render();
    });
}

/** Asks the host's scheduler to accept or decline an idea ticket; its answer, a note if it refused, then shows beside the buttons */
export function sendIdea(
  ticket: string,
  decision:
    { kind: 'idea-accept' } | { kind: 'idea-decline'; word: DiscardWord }
): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || !ticket || c.ideaSending.has(ticket)) return;
  const kind = decision.kind;
  const args: CommandArgs =
    decision.kind === 'idea-decline'
      ? { ticket, word: decision.word }
      : { ticket };
  c.ideaSending.add(ticket);
  c.ideaNotes.delete(ticket);
  render();
  sendCommand(c.target, host, kind, args)
    .then((reply) => {
      if (reply.status === 'refused')
        c.ideaNotes.set(ticket, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the buttons do not flicker
      // back; a command list not loaded yet counts as empty, so a second press can't send it again
      const stored = state.data.deskCommands ?? [];
      if (!stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind,
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      c.ideaNotes.set(
        ticket,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.ideaSending.delete(ticket);
      render();
    });
}

/** Asks the host's scheduler to dismiss a Sentry ticket with a reason; its answer, a note if it refused, then shows on the card */
export function sendSentryDismiss(ticket: string, reason: SentryReason): void {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || !ticket || c.sentrySending.has(ticket)) return;
  const args: CommandArgs = { ticket, reason };
  c.sentrySending.add(ticket);
  c.sentryNotes.delete(ticket);
  render();
  sendCommand(c.target, host, 'sentry-dismiss', args)
    .then((reply) => {
      if (reply.status === 'refused')
        c.sentryNotes.set(ticket, reply.note ?? 'refused');
      // The reply stands in for its row until Realtime delivers it, so the card does not flicker back
      const stored = state.data.deskCommands ?? [];
      if (!stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host,
            kind: 'sentry-dismiss',
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    })
    .catch((error: unknown) => {
      c.sentryNotes.set(
        ticket,
        error instanceof CommandError ? error.message : 'The command failed.'
      );
    })
    .finally(() => {
      c.sentrySending.delete(ticket);
      render();
    });
}

/**
 * Sends one Not ready deck command, `key` naming it for its in-flight mark and note. The reply stands in
 * for a stored command row until Realtime delivers it; `applied` updates the deck's rows at once for
 * a command the function applies itself. Resolves true when the function took it.
 */
async function sendDeck(
  key: string,
  kind: 'ready' | 'later' | 'later-clear' | 'pile' | 'dismiss-batch',
  args: CommandArgs,
  applied?: (deck: DeckPayload, at: string) => DeckPayload
): Promise<boolean> {
  const c = state.controls;
  const host = modelAt(new Date()).controls?.host;
  if (!c.target || !host || c.deckSending.has(key)) return false;
  c.deckSending.add(key);
  c.deckNotes.delete(key);
  render();
  try {
    const reply = await sendCommand(c.target, host, kind, args);
    if (reply.status === 'refused') {
      c.deckNotes.set(key, reply.note ?? 'refused');
      return false;
    }
    const at = new Date().toISOString();
    if (applied)
      state.data.deck = applied(state.data.deck ?? { later: [], pile: [] }, at);
    const stored = state.data.deskCommands ?? [];
    if (!stored.some((row) => row.id === reply.id))
      state.data.deskCommands = [
        ...stored,
        {
          id: reply.id,
          at,
          host,
          kind,
          args,
          actor: 'desk',
          status: reply.status,
          applied_at: reply.status === 'pending' ? null : at,
          note: reply.note
        }
      ];
    return true;
  } catch (error) {
    c.deckNotes.set(
      key,
      error instanceof CommandError ? error.message : 'The command failed.'
    );
    return false;
  } finally {
    c.deckSending.delete(key);
    render();
  }
}

/** Asks the NUC to label a Not ready ticket agent:ready */
export const sendReady = (ticket: string): Promise<boolean> =>
  sendDeck(`ready ${ticket}`, 'ready', { ticket });

/** Puts a Not ready ticket off: to a day, or `until` null until the ticket changes */
export const sendLater = (
  ticket: string,
  until: string | null,
  updatedAt: string
): Promise<boolean> =>
  sendDeck(
    `later ${ticket}`,
    'later',
    { ticket, until, updatedAt },
    (deck, at) => ({
      ...deck,
      later: [
        ...deck.later.filter((l) => l.ticket !== ticket),
        { ticket, until, seen_updated_at: updatedAt, at, actor: 'desk' }
      ]
    })
  );

/** Brings a put-off ticket back to the deck */
export const clearLater = (ticket: string): Promise<boolean> =>
  sendDeck(`later ${ticket}`, 'later-clear', { ticket }, (deck) => ({
    ...deck,
    later: deck.later.filter((l) => l.ticket !== ticket)
  }));

/** Puts a ticket on the Dismiss pile with its reason */
export const pileAdd = (ticket: string, reason: string): Promise<boolean> => {
  const text = reason.trim();
  return sendDeck(
    `pile ${ticket}`,
    'pile',
    { op: 'add', ticket, reason: text },
    (deck, at) => ({
      ...deck,
      pile: [
        ...deck.pile.filter((p) => p.ticket !== ticket),
        { ticket, reason: text, at, actor: 'desk' }
      ]
    })
  );
};

/** Takes a ticket off the Dismiss pile */
export const pileRemove = (ticket: string): Promise<boolean> =>
  sendDeck(`pile ${ticket}`, 'pile', { op: 'remove', ticket }, (deck) => ({
    ...deck,
    pile: deck.pile.filter((p) => p.ticket !== ticket)
  }));

/** Asks the NUC to cancel the pile's tickets, each with its reason as a comment; the pile keeps what it refuses */
export const sendDismissBatch = (
  items: { ticket: string; reason: string }[]
): Promise<boolean> =>
  sendDeck('batch', 'dismiss-batch', { items: items.slice(0, BATCH_MAX) });

/**
 * Opens a new chat thread with text waiting in the message box for the viewer to send: about `item`,
 * pinned at its top (by default the text names it), or with only the given text and no pin. `focus`
 * puts the caret in the box, which then keeps text it already holds
 */
export function askAbout(
  item: AskItem | string,
  text?: string,
  { focus = false }: { focus?: boolean } = {}
): void {
  if (typeof item === 'string') chatActions.select(null);
  else chatActions.ask(item);
  frame.chatPrefill = {
    text: typeof item === 'string' ? item : (text ?? askText(item)),
    seq: (chatPrefillSeq += 1),
    ...(focus ? { focus } : {})
  };
  // The page title would take the focus the box asks for
  showPage('chat', !focus);
}

/** The message box has taken the prefill; a remount of the box must not apply it again */
export function clearChatPrefill(): void {
  frame.chatPrefill = null;
}

/** What a quick capture starts the message box with */
export const CAPTURE_TEXT = 'Draft a ticket: ';

/** Opens a new chat thread with the capture text in the box and the caret after it; nothing is sent */
export function captureNote(): void {
  askAbout(CAPTURE_TEXT, undefined, { focus: true });
}

/** Shows the chat page with the thread `id` open */
export function openChatThread(id: string): void {
  chatActions.select(id);
  showPage('chat');
}

/** Sends one command for a control; the row's own state then arrives over Realtime */
export function sendControl(
  control: Control,
  host: string,
  kind: ControlKind,
  args: CommandArgs = {}
): void {
  const c = state.controls;
  if (!c.target || c.sending.has(control)) return;
  c.sending.add(control);
  c.failed.delete(control);
  c.awaiting.delete(control);
  render();
  sendCommand(c.target, host, kind, args)
    .then((reply) => {
      c.awaiting.set(control, {
        ...reply,
        host,
        kind,
        args,
        at: Date.now()
      });
      // A refused value stays in the stepper to adjust; an accepted one shows once the host reports it
      // (a pending plan-hold keeps its asked values in the steppers meanwhile)
      if (reply.status !== 'refused' && control === 'limit')
        delete c.drafts[control];
      if (reply.status !== 'refused' && control === 'plan-hold')
        c.holdDrafts = {};
    })
    .catch((error: unknown) => {
      c.failed.set(control, {
        kind,
        note:
          error instanceof CommandError ? error.message : 'The command failed.'
      });
    })
    .finally(() => {
      c.sending.delete(control);
      render();
    });
}

/** Whether the page has an adapter, for the notice */
export const hasAdapter = (): boolean => adapter !== null;
