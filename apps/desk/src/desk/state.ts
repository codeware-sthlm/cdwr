import type { DataFailure } from '../data';
import type { Issue, OpenStatusType } from '../linear';
import type {
  ActivityPayload,
  ChannelStatus,
  ChatThreadRow,
  DeckPayload,
  DeployAppResultRow,
  DeployRunRow,
  DeskCommandRow,
  DeskMarkRow,
  DismissalRow,
  FlowPayload,
  GapDismissalRow,
  GithubEventRow,
  GuardConfig,
  HostMetricRow,
  IssueEventRow,
  NoticeRow,
  PlanUsageRow,
  RefinementPayload,
  RunsPayload,
  SessionRow,
  SnoozeRow,
  SuggestionCardsPayload,
  TenantsPayload,
  UsageHourRow,
  UsagePayload
} from '../supabase';

import type { ChatItem, ChatThread } from './chat';
import type { ChatHit } from './chat-client';
import type { AskItem } from './chat-pins';
import type {
  CommandArgs,
  CommandReply,
  CommandTarget,
  Control,
  ControlKind
} from './commands';
import { STATES } from './constants';
import type { Device } from './device';
import type { ApplyItem } from './parsers';
import type {
  AgentNote,
  Idea,
  NoticeLevel,
  PlanProgress,
  PlanStep,
  ReviewRecord,
  SentryReport
} from './types';
import type { HoldField, StepControl } from './view/controls';
import { canonicalId, isTicketId } from './view/ids';

/** What the page keeps of a ticket's description and relations */
export type Detail = PlanProgress & {
  idea: Idea | null;
  /** The rows of the plan's Status table, each with how far it is; absent for a detail read before they were kept */
  stepList?: PlanStep[];
  /** The triage-sentry report of a `sentry` ticket; null when the description carries none */
  sentry: SentryReport | null;
  blockedBy: string[];
  pr: number | null;
  /** When Linear last synced that PR's attachment, in ms; the evidence of GitHub activity the webhook check compares with */
  prAt: number | null;
};

/** The Notices tab's filter: every notice, or one level */
export type NoticeFilter = 'all' | NoticeLevel;

export const TREE_SHOWS = [
  'open',
  'gaps',
  'unqueued',
  'active',
  'done'
] as const;

/** What the Ticket tree lists: the open roots, those with a gap, those the queue would never pick, those with work under way, queued or waiting, or the Done tickets as a flat list */
export type TreeShow = (typeof TREE_SHOWS)[number];

/** The Ticket tree's filters: one set of roots to show, and whether finished roots and branches come back */
export type TreeFilter = { show: TreeShow; finished: boolean };

export const NO_TREE_FILTER: TreeFilter = { show: 'open', finished: false };

const isTreeShow = (value: unknown): value is TreeShow =>
  TREE_SHOWS.some((s) => s === value);

/** A stored filter in the current shape or one of the two older ones; null for anything else */
export const treeFilterOf = (value: unknown): TreeFilter | null => {
  if (typeof value !== 'object' || value === null) return null;
  if (
    'show' in value &&
    isTreeShow(value.show) &&
    'finished' in value &&
    typeof value.finished === 'boolean'
  )
    return { show: value.show, finished: value.finished };
  if (
    'closed' in value &&
    typeof value.closed === 'boolean' &&
    'gaps' in value &&
    typeof value.gaps === 'boolean' &&
    'unqueued' in value &&
    typeof value.unqueued === 'boolean'
  )
    return {
      show: value.gaps ? 'gaps' : value.unqueued ? 'unqueued' : 'open',
      finished: value.closed
    };
  if (
    'scope' in value &&
    (value.scope === 'open' || value.scope === 'all') &&
    'gaps' in value &&
    typeof value.gaps === 'boolean'
  )
    return {
      show: value.gaps ? 'gaps' : 'open',
      finished: value.scope === 'all'
    };
  return null;
};

/** The hashes of the sheets the desk had before its pages, and the route that took each one's place; `ticket/<COD-n>` is read apart */
export const OLD_SHEET_IDS: ReadonlyMap<string, string> = new Map([
  ['before', ''],
  ['next', '/queue/table'],
  ['review', '/queue/prs'],
  ['after', '/queue/prs'],
  ['limit', '/queue/prs'],
  ['handoffs', '/queue/loops'],
  ['all', '/queue'],
  ['ideas', '/cinema'],
  ['tree', '/tickets'],
  ['session', '/agent'],
  ['scheduler', '/agent/scheduler'],
  ['runs', '/agent/runs'],
  ['timers', '/agent/timers'],
  ['plan', '/agent/plan'],
  ['shipped', '/agent/shipped'],
  ['effort', '/agent/effort'],
  ['spend', '/agent/effort'],
  ['ticketcost', '/agent/effort'],
  ['health', '/agent/hosts'],
  ['nuc', '/agent/hosts'],
  ['/health', '/agent/hosts'],
  ['activity', '/activity'],
  ['notices', '/activity/notices'],
  ['platform', '/sites'],
  ['tenants', '/sites'],
  ['guard', '/guard']
]);

/** The older Suggestions tab's hash, `/queue/ideas[/<id>]` */
const OLD_IDEAS_HASH = /^\/queue\/ideas(?=\/|$)/;

/** The older Tree tab's hash, `/queue/tree[/<COD-n>]` */
const OLD_TREE_HASH = /^\/queue\/tree(?=\/|$)/;

/** The older Hand-offs tab's hash, `/queue/handoffs[/<COD-n>]`, which became Loops */
const OLD_HANDOFFS_HASH = /^\/queue\/handoffs(?=\/|$)/;

/** The older Needs you tab's hash with a ticket, `/queue/needs/<COD-n>`, whose pane Loops carries now */
const OLD_NEEDS_TICKET_HASH = /^\/queue\/needs(?=\/)/;

/** The phone's older Home and Waiting on me hashes, `/home` and `/waiting[/<anything>]` with or without a query, which the Overview took over */
const OLD_PHONE_HASH = /^\/(?:home|waiting)(?:[/?]|$)/;

/** Their link to one ticket, `/home?item=COD-12` or `/waiting?item=COD-12` */
const OLD_PHONE_ITEM_HASH = /^\/(?:home|waiting)\?(?:[^#]*&)?item=([^&]+)/;

/** The phone's older Not ready page, `/not-ready[/<COD-n>]`, which became Decide */
const OLD_NOT_READY_HASH = /^\/not-ready(?=\/|$)/;

/** A start hash with an older one replaced by the route that took its place: a sheet id, the Suggestions tab, the Tree tab, Hand-offs, Needs you (the Overview, or Loops with a ticket), the phone's Home and Waiting on me (the Overview) or its Not ready page (Decide) */
export const redirectOf = (hash: string): string => {
  const sheet = OLD_SHEET_IDS.get(hash);
  if (sheet !== undefined) return sheet;
  // A push still links `/home?item=COD-12`: the ticket opens in its pane on Tickets
  const item = OLD_PHONE_ITEM_HASH.exec(hash)?.[1];
  const ticket = item ? (isTicketId(item) ? item : canonicalId(item)) : null;
  if (ticket) return `/tickets/${ticket}`;
  if (hash === '/needs' || hash === '/queue/needs' || OLD_PHONE_HASH.test(hash))
    return '';
  return hash
    .replace(OLD_NOT_READY_HASH, '/decide')
    .replace(OLD_IDEAS_HASH, '/cinema')
    .replace(OLD_TREE_HASH, '/tickets')
    .replace(OLD_HANDOFFS_HASH, '/queue/loops')
    .replace(OLD_NEEDS_TICKET_HASH, '/queue/loops');
};

/** The sidebar's pages, in its order */
export const PAGES = [
  'overview',
  'decide',
  'pile',
  'platform',
  'progress',
  'queue',
  'cinema',
  'chat',
  'tickets',
  'refinement',
  'sites',
  'agent',
  'database',
  'sentry',
  'guard',
  'activity'
] as const;

/** The pages */
export type View = (typeof PAGES)[number];

/** What draws a page */
export type Surface =
  | 'overview'
  | 'decide'
  | 'pile'
  | 'platform'
  | 'progress'
  | 'agent'
  | 'database'
  | 'sentry'
  | 'queue'
  | 'cinema'
  | 'chat'
  | 'tickets'
  | 'refinement'
  | 'sites'
  | 'guard'
  | 'activity';

/** What a page draws */
export type PageTarget = { surface: Surface };

export const PAGE_TARGET: Record<View, PageTarget> = {
  overview: { surface: 'overview' },
  decide: { surface: 'decide' },
  pile: { surface: 'pile' },
  platform: { surface: 'platform' },
  progress: { surface: 'progress' },
  queue: { surface: 'queue' },
  cinema: { surface: 'cinema' },
  chat: { surface: 'chat' },
  tickets: { surface: 'tickets' },
  refinement: { surface: 'refinement' },
  sites: { surface: 'sites' },
  agent: { surface: 'agent' },
  database: { surface: 'database' },
  sentry: { surface: 'sentry' },
  guard: { surface: 'guard' },
  activity: { surface: 'activity' }
};

export const isView = (value: unknown): value is View =>
  PAGES.some((page) => page === value);

/** The URL hash of a view, without the `#`: none for the Overview */
export const hashOfView = (view: View): string =>
  view === 'overview' ? '' : `/${view}`;

/** The view a URL hash names: `/<page>`, or an older hash (`platform`, `tenants`, `guard`); null for anything else, which opens the Overview */
export const viewOf = (value: unknown): View | null => {
  if (typeof value !== 'string') return null;
  if (value.startsWith('/')) {
    // A query (`/progress?item=COD-12`) names no other page
    const id = value.slice(1).split('?')[0];
    return isView(id) ? id : null;
  }
  return value === 'platform' || value === 'tenants'
    ? 'sites'
    : value === 'guard'
      ? 'guard'
      : null;
};

/** The ticket a hash of `page` names, `/<page>?item=COD-12`, as the canonical id; null for none or any other hash */
const pageItemOf = (value: unknown, page: 'progress'): string | null => {
  if (typeof value !== 'string') return null;
  const [path, query] = value.split('?');
  if (path !== `/${page}` || query === undefined) return null;
  const raw = new URLSearchParams(query).get('item');
  if (!raw) return null;
  return isTicketId(raw) ? raw : canonicalId(raw);
};

/** The ticket an In progress hash names, `/progress?item=COD-12`, as the canonical id; null for none or any other hash */
export const progressItemOf = (value: unknown): string | null =>
  pageItemOf(value, 'progress');

/** The Queue page's tabs, in order */
export const QUEUE_TABS = [
  'table',
  'board',
  'prs',
  'loops',
  'not-ready',
  'all'
] as const;

export type QueueTab = (typeof QUEUE_TABS)[number];

/** The tabs that list queue rows in a table; the Board draws cards, and Not ready lists the deck's cards */
export type TableTab = Exclude<QueueTab, 'board' | 'not-ready'>;

export const QUEUE_TAB_TITLE: Record<QueueTab, string> = {
  table: 'On the table',
  board: 'Board',
  prs: 'Open PRs',
  loops: 'Loops',
  'not-ready': 'Not ready',
  all: 'All open'
};

export const isQueueTab = (value: unknown): value is QueueTab =>
  QUEUE_TABS.some((tab) => tab === value);

/** A tab and the ticket whose pane is open on it */
export type QueueTarget = { tab: QueueTab; ticket: string | null };

/** The view that shows a tab: every tab is Queue */
export const viewOfQueue = (_tab: QueueTab): View => 'queue';

/** The URL hash of a tab, without the `#`: `/queue` for the default, else `/queue/<tab>`, and `/queue/<tab>/<COD-n>` with a pane */
export const hashOfQueue = ({ tab, ticket }: QueueTarget): string =>
  ticket
    ? `/queue/${tab}/${ticket}`
    : tab === 'all'
      ? '/queue'
      : `/queue/${tab}`;

/** The tabs' older ids: Up next became On the table, In flight became Open PRs, Hand-offs and Needs you became Loops */
const OLD_QUEUE_TABS: Readonly<Record<string, QueueTab>> = {
  next: 'table',
  flight: 'prs',
  handoffs: 'loops',
  needs: 'loops'
};

/** The tab and pane a URL hash names: the hashes `hashOfQueue` writes, and the older tab ids `next`, `flight`, `handoffs` and `needs`; null for anything else */
export const queueOf = (value: unknown): QueueTarget | null => {
  if (typeof value !== 'string') return null;
  if (value === '/queue') return { tab: 'all', ticket: null };
  const [, root, id, raw, ...rest] = value.split('/');
  const tab =
    id !== undefined && Object.hasOwn(OLD_QUEUE_TABS, id)
      ? OLD_QUEUE_TABS[id]
      : id;
  if (value[0] !== '/' || root !== 'queue' || !isQueueTab(tab)) return null;
  if (rest.length) return null;
  const ticket =
    raw === undefined ? null : isTicketId(raw) ? raw : canonicalId(raw);
  return { tab, ticket };
};

/** The Sites page's tabs, in order */
export const SITES_TABS = [
  'sites',
  'problems',
  'drift',
  'deploys',
  'previews'
] as const;

export type SitesTab = (typeof SITES_TABS)[number];

export const SITES_TAB_TITLE: Record<SitesTab, string> = {
  sites: 'Sites',
  problems: 'Problems',
  drift: 'Drift',
  deploys: 'Deploys',
  previews: 'Previews'
};

export const isSitesTab = (value: unknown): value is SitesTab =>
  SITES_TABS.some((tab) => tab === value);

/** A tab and the site whose pane is open on it, by the tenant's slug or `_shared` */
export type SitesTarget = { tab: SitesTab; key: string | null };

/** The URL hash of a tab, without the `#`: `/sites`, `/sites/<tab>`, and `/sites/<tab>/<key>` with a pane */
export const hashOfSites = ({ tab, key }: SitesTarget): string =>
  key ? `/sites/${tab}/${key}` : tab === 'sites' ? '/sites' : `/sites/${tab}`;

/** The tab and pane a URL hash names: the hashes `hashOfSites` writes; null for anything else */
export const sitesOf = (value: unknown): SitesTarget | null => {
  if (typeof value !== 'string') return null;
  if (value === '/sites') return { tab: 'sites', key: null };
  const [, root, tab, key, ...rest] = value.split('/');
  if (value[0] !== '/' || root !== 'sites' || !isSitesTab(tab)) return null;
  if (rest.length || key === '') return null;
  return { tab, key: key ?? null };
};

/** The Agent page's tabs, in order */
export const AGENT_TABS = [
  'session',
  'runs',
  'scheduler',
  'timers',
  'plan',
  'effort',
  'shipped',
  'flow',
  'hosts'
] as const;

export type AgentTab = (typeof AGENT_TABS)[number];

export const AGENT_TAB_TITLE: Record<AgentTab, string> = {
  session: 'Session',
  runs: 'Runs',
  scheduler: 'Scheduler',
  timers: 'Timers',
  plan: 'Plan usage',
  effort: 'Effort',
  shipped: 'Shipped',
  flow: 'Flow',
  hosts: 'Hosts'
};

export const isAgentTab = (value: unknown): value is AgentTab =>
  AGENT_TABS.some((tab) => tab === value);

/** A tab and the item whose pane is open on it: a run by its start time, a host by its name */
export type AgentTarget = { tab: AgentTab; id: string | null };

/** The URL hash of a tab, without the `#`: `/agent`, `/agent/<tab>`, and `/agent/<tab>/<id>` with a pane */
export const hashOfAgent = ({ tab, id }: AgentTarget): string =>
  id
    ? `/agent/${tab}/${encodeURIComponent(id)}`
    : tab === 'session'
      ? '/agent'
      : `/agent/${tab}`;

/** The tab and pane a URL hash names: the hashes `hashOfAgent` writes, and the older `health` and `nuc`, which open Hosts; null for anything else */
export const agentOf = (value: unknown): AgentTarget | null => {
  if (typeof value !== 'string') return null;
  if (value === 'health' || value === 'nuc' || value === '/health')
    return { tab: 'hosts', id: null };
  if (value === '/agent') return { tab: 'session', id: null };
  const [, root, tab, id, ...rest] = value.split('/');
  if (value[0] !== '/' || root !== 'agent' || !isAgentTab(tab)) return null;
  if (rest.length || id === '') return null;
  if (id === undefined) return { tab, id: null };
  try {
    return { tab, id: decodeURIComponent(id) };
  } catch {
    return null;
  }
};

/** A ticket id from a hash part: the canonical form, else null */
const ticketOf = (raw: string): string | null =>
  isTicketId(raw) ? raw : canonicalId(raw);

/** The URL hash of a page of cards, without the `#`: `/<root>`, and `/<root>/<COD-n>` with a card on show */
export const hashOfCard = (root: string, ticket: string | null): string =>
  ticket ? `/${root}/${ticket}` : `/${root}`;

/** The reader of a page of cards' hash: the card it names, null for none; undefined when the hash is no hash of `root` */
export const cardHashOf =
  (root: string) =>
  (value: unknown): string | null | undefined => {
    if (typeof value !== 'string') return undefined;
    const [, page, raw, ...rest] = value.split('/');
    if (value[0] !== '/' || page !== root || rest.length) return undefined;
    return raw === undefined ? null : (ticketOf(raw) ?? undefined);
  };

/** The URL hash of the phone's Decide page, without the `#`: `/decide`, and `/decide/<COD-n>` with a card on show */
export const hashOfDecide = (ticket: string | null): string =>
  hashOfCard('decide', ticket);

/** The card a Decide hash names, null for none; undefined when the hash is no Decide hash */
export const decideOf = cardHashOf('decide');

/** The URL hash of the Sentry page, without the `#`: `/sentry`, and `/sentry/<COD-n>` with a pane */
export const hashOfSentry = (ticket: string | null): string =>
  ticket ? `/sentry/${ticket}` : '/sentry';

/** The pane a Sentry hash names, null for none; undefined when the hash is no Sentry hash */
export const sentryOf = (value: unknown): string | null | undefined => {
  if (value === '/sentry') return null;
  if (typeof value !== 'string' || !value.startsWith('/sentry/'))
    return undefined;
  return ticketOf(value.slice('/sentry/'.length)) ?? undefined;
};

/** The URL hash of the Cinema page, without the `#`: `/cinema`, and `/cinema/<COD-n>` with a card open */
export const hashOfCinema = (ticket: string | null): string =>
  hashOfCard('cinema', ticket);

/** The card a Cinema hash names, null for none; undefined when the hash is no Cinema hash */
export const cinemaOf = cardHashOf('cinema');

/** The URL hash of the Tickets page, without the `#`: `/tickets`, and `/tickets/<COD-n>` with a pane */
export const hashOfTickets = (ticket: string | null): string =>
  ticket ? `/tickets/${ticket}` : '/tickets';

/** The pane a Tickets hash names, null for none; undefined when the hash is no Tickets hash */
export const ticketsOf = (value: unknown): string | null | undefined => {
  if (typeof value !== 'string') return undefined;
  const [, root, raw, ...rest] = value.split('/');
  if (value[0] !== '/' || root !== 'tickets' || rest.length) return undefined;
  return raw === undefined ? null : (ticketOf(raw) ?? undefined);
};

/** The URL hash of the Refinement page, without the `#`: `/refinement`, and `/refinement/<COD-n>` with a pane */
export const hashOfRefinement = (ticket: string | null): string =>
  ticket ? `/refinement/${ticket}` : '/refinement';

/** The pane a Refinement hash names, null for none; undefined when the hash is no Refinement hash */
export const refinementOf = (value: unknown): string | null | undefined => {
  if (typeof value !== 'string') return undefined;
  const [, root, raw, ...rest] = value.split('/');
  if (value[0] !== '/' || root !== 'refinement' || rest.length)
    return undefined;
  return raw === undefined ? null : (ticketOf(raw) ?? undefined);
};

/** What the Refinement table filters a ticket's Linear project on: its state, or none */
export const REFINE_PROJECTS = ['all', 'started', 'open', 'none'] as const;

export type RefineProject = (typeof REFINE_PROJECTS)[number];

export const isRefineProject = (value: unknown): value is RefineProject =>
  REFINE_PROJECTS.some((p) => p === value);

/** The Refinement table's filters: only the tickets with an open proposal, and the project state */
export type RefineFilter = { proposalsOnly: boolean; project: RefineProject };

/** The URL hash of the Guard page, without the `#`: `/guard`, and `/guard/<area>` with a pane */
export const hashOfGuard = (area: string | null): string =>
  area ? `/guard/${encodeURIComponent(area)}` : '/guard';

/** The pane a Guard hash names, null for none, the older bare `guard` included; undefined when the hash is no Guard hash */
export const guardOf = (value: unknown): string | null | undefined => {
  if (value === '/guard' || value === 'guard') return null;
  if (typeof value !== 'string' || !value.startsWith('/guard/'))
    return undefined;
  const raw = value.slice('/guard/'.length);
  if (!raw || raw.includes('/')) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
};

/** The Activity page's tabs, in order */
export const ACTIVITY_TABS = ['activity', 'notices', 'night'] as const;

export type ActivityTab = (typeof ACTIVITY_TABS)[number];

export const ACTIVITY_TAB_TITLE: Record<ActivityTab, string> = {
  activity: 'Activity',
  notices: 'Notices',
  night: 'Night'
};

export const isActivityTab = (value: unknown): value is ActivityTab =>
  ACTIVITY_TABS.some((tab) => tab === value);

/** A tab and the ticket whose pane is open on it */
export type ActivityTarget = { tab: ActivityTab; ticket: string | null };

/** The URL hash of a tab, without the `#`: `/activity`, `/activity/notices`, and `/activity/<tab>/<COD-n>` with a pane */
export const hashOfActivity = ({ tab, ticket }: ActivityTarget): string =>
  ticket
    ? `/activity/${tab}/${ticket}`
    : tab === 'activity'
      ? '/activity'
      : `/activity/${tab}`;

/** The tab and pane a URL hash names: the hashes `hashOfActivity` writes, and the older sheet hashes `activity` and `notices`; null for anything else */
export const activityOf = (value: unknown): ActivityTarget | null => {
  if (typeof value !== 'string') return null;
  if (value === 'activity' || value === '/activity')
    return { tab: 'activity', ticket: null };
  if (value === 'notices') return { tab: 'notices', ticket: null };
  const [, root, tab, raw, ...rest] = value.split('/');
  if (value[0] !== '/' || root !== 'activity' || !isActivityTab(tab))
    return null;
  if (rest.length) return null;
  if (raw === undefined) return { tab, ticket: null };
  const ticket = ticketOf(raw);
  return ticket ? { tab, ticket } : null;
};

/** Which device shows a page: the phone, the desktop or both; a new page fails to compile until it is assigned */
export const PAGE_DEVICE = {
  // The phone draws it compactly
  overview: 'both',
  decide: 'phone',
  pile: 'phone',
  platform: 'phone',
  progress: 'phone',
  queue: 'desktop',
  cinema: 'desktop',
  // A card's Ask button opens it
  chat: 'both',
  // The ticket pane lives on it
  tickets: 'both',
  refinement: 'desktop',
  // The phone has the Platform page instead
  sites: 'desktop',
  agent: 'desktop',
  database: 'desktop',
  sentry: 'desktop',
  guard: 'desktop',
  activity: 'desktop'
} as const satisfies Record<View, Device | 'both'>;

/** Whether the device shows the page */
export const showsPage = (view: View, device: Device): boolean =>
  PAGE_DEVICE[view] === 'both' || PAGE_DEVICE[view] === device;

/** The pages the device shows, in the sidebar's order */
export const pagesOn = (device: Device): View[] =>
  PAGES.filter((page) => showsPage(page, device));

/** The page the device opens on: the Overview, on both */
export const landingOf = (): View => 'overview';

/** The pages that stand in for each other across the devices */
const COUNTERPART: Partial<Record<View, View>> = {
  sites: 'platform',
  platform: 'sites'
};

/** The page the device shows in place of `view`: itself when shown, else its counterpart, else the device's landing page */
export const counterpartOf = (view: View, device: Device): View => {
  if (showsPage(view, device)) return view;
  const other = COUNTERPART[view];
  return other && showsPage(other, device) ? other : landingOf();
};

/** The page a hash shows and the ticket whose pane it opens; the page is null for a hash that names none, the empty one included */
const targetOfHash = (
  hash: string
): { page: View | null; ticket: string | null } => {
  const queue = queueOf(hash);
  if (queue) return { page: viewOfQueue(queue.tab), ticket: queue.ticket };
  const activity = activityOf(hash);
  if (activity) return { page: 'activity', ticket: activity.ticket };
  const panes: [View, (value: unknown) => string | null | undefined][] = [
    ['cinema', cinemaOf],
    ['decide', decideOf],
    ['tickets', ticketsOf],
    ['sentry', sentryOf],
    ['refinement', refinementOf]
  ];
  for (const [page, read] of panes) {
    const ticket = read(hash);
    if (ticket !== undefined) return { page, ticket };
  }
  if (sitesOf(hash)) return { page: 'sites', ticket: null };
  if (agentOf(hash)) return { page: 'agent', ticket: null };
  if (guardOf(hash) !== undefined) return { page: 'guard', ticket: null };
  const view = viewOf(hash);
  if (view) return { page: view, ticket: null };
  // The old Ticket sheet's `ticket/<COD-n>` opens the ticket's pane on the Queue page
  const ticket = hash.startsWith('ticket/') ? ticketOf(hash.slice(7)) : null;
  return { page: ticket ? 'queue' : null, ticket };
};

/**
 * The Not ready deck on the device that shows it the other way: the phone's Decide page and
 * the desktop's Queue › Not ready tab stand in for each other, the card or pane they name kept
 */
const notReadyFor = (hash: string, device: Device): string | null => {
  const card = decideOf(hash);
  if (card !== undefined && !showsPage('decide', device))
    return showsPage('queue', device)
      ? hashOfQueue({ tab: 'not-ready', ticket: card })
      : null;
  const queue = queueOf(hash);
  if (queue?.tab === 'not-ready' && !showsPage('queue', device))
    return showsPage('decide', device) ? hashOfDecide(queue.ticket) : null;
  return null;
};

/**
 * A start hash for the device: unchanged when the device shows its page, or when it names no
 * page. The Not ready deck goes to the device's own form of it. A hash for another page the
 * device doesn't show goes to that ticket's pane on Tickets when it names a ticket, else to the
 * page's counterpart, else to the device's landing page.
 */
export const hashForDevice = (hash: string, device: Device): string => {
  const deck = notReadyFor(hash, device);
  if (deck !== null) return deck;
  const { page, ticket } = targetOfHash(hash);
  if (page === null || showsPage(page, device)) return hash;
  if (ticket && showsPage('tickets', device)) return hashOfTickets(ticket);
  return hashOfView(counterpartOf(page, device));
};

/** The Done list of the Tickets page: `windows` Done windows read so far; `issues` is null until the first read arrives */
export type DoneList = {
  windows: number;
  issues: Issue[] | null;
  loading: boolean;
};

/** What the sources have delivered; null until they have */
export type DeskData = {
  /** State type -> issues */
  buckets: Map<OpenStatusType, Issue[]>;
  /** Agent tickets completed in the last 30 days */
  closed: Issue[] | null;
  /** `sentry` tickets Done or Canceled in the last 180 days, archived ones too */
  closedSentry: Issue[] | null;
  /** Done tickets for the Done view; null until it is first asked for */
  done: DoneList | null;
  /** agent-idea tickets updated in the last 60 days, every state */
  ideas: Issue[] | null;
  runs: RunsPayload | null;
  usage: UsagePayload | null;
  activity: ActivityPayload | null;
  /** The host's samples of the last 24 hours, oldest first */
  hostMetrics: HostMetricRow[] | null;
  /** The plan's usage samples of the last 8 days */
  planUsage: PlanUsageRow[] | null;
  /** The hourly usage rows of the last 8 days */
  usageHours: UsageHourRow[] | null;
  /** One row per PR or branch, newest first */
  githubEvents: GithubEventRow[] | null;
  /** The newest deploy runs; null until the table has been read, which a missing one never is */
  deployRuns: DeployRunRow[] | null;
  deployAppResults: DeployAppResultRow[] | null;
  /** The sessions seen in the last 24 hours, newest first */
  sessions: SessionRow[] | null;
  /** The desk commands of the last 24 hours, oldest first */
  deskCommands: DeskCommandRow[] | null;
  /** Every snoozed ticket, by ticket */
  snoozes: SnoozeRow[] | null;
  /** The newest review; null before it loads, or when there is none */
  reviews: ReviewRecord | null;
  /** Every dismissed finding; null before it loads */
  dismissals: DismissalRow[] | null;
  /** Every dismissed gap, newest first; null before it loads */
  gapDismissals: GapDismissalRow[] | null;
  /** The desk's marks, such as the Activity mark; null before they load */
  deskMarks: DeskMarkRow[] | null;
  /** The chat threads, newest message first; null before they load */
  chatThreads: ChatThreadRow[] | null;
  /** The platform state of every tenant and the commit main deploys; null before it loads */
  tenants: TenantsPayload | null;
  /** The newest notices, newest first; null before they load */
  notices: NoticeRow[] | null;
  /** The guard's live rows: the desk's holds and its area levels; null before they load */
  guard: GuardConfig | null;
  /** The Flow tab's stays, waits and week of sessions; null before they load */
  flow: FlowPayload | null;
  /** The suggestion reel's cards and their bucket; null before they load */
  suggestionCards: SuggestionCardsPayload | null;
  /** The weekly refinement: its newest run, the score index and the accepted proposals; null before they load */
  refinement: RefinementPayload | null;
  /** The Not ready deck's later and pile rows; null before they load */
  deck: DeckPayload | null;
  /** The Realtime channel as the adapter reports it */
  connection: Connection;
  /** When the open tickets were last stored, in ms */
  storedAt: number | null;
};

/** The Realtime channel: whether it is joined, how often it dropped, since when it is up or down, its last status, when the next retry fires, and the newest issue event it brought */
export type Connection = {
  live: boolean;
  retries: number;
  upSince: number | null;
  /** When the channel went (or started) down, in ms; null while it is up */
  downSince: number | null;
  /** The last status the channel reported; null before any */
  status: ChannelStatus | null;
  /** When the backoff timer fires next, in ms; null with none pending */
  nextAt: number | null;
  lastIssue: IssueEventRow | null;
};

/** What the viewer has chosen */
export type DeskUi = {
  /** The Ticket tree's filters */
  tree: TreeFilter;
  /** The roots the viewer opened (true) or closed (false) by hand, over the default of their state */
  treeOpen: Record<string, boolean>;
  /** The Review panel on the Tickets page is open; never kept */
  reviewOpen: boolean;
  /** The parents whose finished sub-issues the viewer showed, for that branch only; never kept */
  treeFinished: Record<string, boolean>;
  /** The Activity page's ticket filter, `all` or a ticket id */
  actFilter: string;
  /** The Notices tab's filter */
  noticeFilter: NoticeFilter;
  /** The view on show */
  view: View;
  /** The Queue page's tab; Needs you when the view is `needs` */
  queueTab: QueueTab;
  /** The ticket whose pane the Queue page shows; null with none open */
  queueTicket: string | null;
  /** The card the Cinema page has on the stage; null for the first to decide */
  cinemaTicket: string | null;
  /** The card the Not ready hash names: the one asked for, then the one on show; null for none */
  notReadyTicket: string | null;
  /** The ticket whose pane the Tickets page shows; null with none open */
  ticketsTicket: string | null;
  /** The ticket whose pane the Refinement page shows; null with none open */
  refineTicket: string | null;
  /** The Refinement table's filters; never kept */
  refineFilter: RefineFilter;
  /** The Sites page's tab */
  sitesTab: SitesTab;
  /** The site whose pane the Sites page shows; null with none open */
  sitesKey: string | null;
  /** The Agent page's tab */
  agentTab: AgentTab;
  /** The run or host whose pane the Agent page shows; null with none open */
  agentId: string | null;
  /** The ticket whose pane the Sentry page shows; null with none open */
  sentryTicket: string | null;
  /** The area whose pane the Guard page shows; null with none open */
  guardArea: string | null;
  /** The Activity page's tab */
  activityTab: ActivityTab;
  /** The ticket whose pane the Activity page shows; null with none open */
  activityTicket: string | null;
};

/** The desk's own side of the controls */
export type ControlsUi = {
  /** Where commands go; null without a control token, which hides the controls */
  target: CommandTarget | null;
  /** Stepper values not yet applied */
  drafts: Partial<Record<StepControl, number>>;
  /** The usage hold's thresholds not yet applied */
  holdDrafts: Partial<Record<HoldField, number>>;
  /** Controls whose request is in flight */
  sending: Set<Control>;
  /** A failure that stored no row (network, token), shown until the control is used again */
  failed: Map<Control, { kind: ControlKind; note: string }>;
  /** The function's reply to each control's last command, standing in for its row until that arrives; `at` in ms */
  awaiting: Map<
    Control,
    CommandReply & {
      host: string;
      kind: ControlKind;
      args: CommandArgs;
      at: number;
    }
  >;
  /** The abandon button asks for confirmation until `until` (ms), for the session it showed */
  confirm: { until: number; session: string | null } | null;
  /** Tickets whose snooze or wake request is in flight */
  snoozing: Set<string>;
  /** Ticket -> why its last snooze or wake did not go through, shown until it is used again */
  snoozeNotes: Map<string, string>;
  /** Finding ids whose dismiss request is in flight */
  dismissing: Set<string>;
  /** Finding id -> why its last dismiss did not go through, shown until it is used again */
  dismissNotes: Map<string, string>;
  /** Gap ids whose dismiss or restore request is in flight */
  gapDismissing: Set<string>;
  /** Gap id -> why its last dismiss or restore did not go through, shown until it is used again */
  gapDismissNotes: Map<string, string>;
  /** The Review now request is in flight */
  reviewing: boolean;
  /** Why the last Review now did not go through, shown until it is used again */
  reviewNote: string | null;
  /** Ticket -> when its Label button asked for confirmation, in ms */
  labelConfirm: Map<string, number>;
  /** Tickets whose label request is in flight */
  labelling: Set<string>;
  /** Ticket -> when it was labelled, in ms */
  labelled: Map<string, number>;
  /** Ticket -> why its last label request failed, shown until it is used again */
  labelNotes: Map<string, string>;
  /** Ticket -> when its Merge button asked for confirmation, in ms */
  mergeConfirm: Map<string, number>;
  /** `prCommandKey`s whose Copilot or Merge request is in flight */
  prSending: Set<string>;
  /** `prCommandKey` -> why its last request failed or was refused, shown until it is used again */
  prNotes: Map<string, string>;
  /** `dropCommandKey`s whose Drop request is in flight */
  dropSending: Set<string>;
  /** `dropCommandKey` -> why its last Drop failed or was refused, shown until it is used again */
  dropNotes: Map<string, string>;
  /** `doneCommandKey`s whose Done request is in flight */
  doneSending: Set<string>;
  /** `doneCommandKey` -> why its last Done failed or was refused, shown until it is used again */
  doneNotes: Map<string, string>;
  /** `retry <ticket>`, `resend <id>` and `dismiss <id>` whose Retry apply, Resend or Dismiss request is in flight */
  recoverSending: Set<string>;
  /** The same keys -> why the last request failed or was refused, shown until it is used again */
  recoverNotes: Map<string, string>;
  /** Sentry short ids whose Triage request is in flight */
  triageSending: Set<string>;
  /** Sentry short id -> why its last Triage failed or was refused, shown until it is used again */
  triageNotes: Map<string, string>;
  /** Idea tickets whose Yes or No request is in flight */
  ideaSending: Set<string>;
  /** Idea ticket -> why its last Yes or No failed or was refused, shown until it is used again */
  ideaNotes: Map<string, string>;
  /** Sentry tickets whose Dismiss request is in flight */
  sentrySending: Set<string>;
  /** Sentry ticket -> why its last Dismiss failed or was refused, shown until it is used again */
  sentryNotes: Map<string, string>;
  /** Keys (`ready COD-n`, `later COD-n`, `pile COD-n`, `batch`) whose Not ready deck request is in flight */
  deckSending: Set<string>;
  /** Deck key -> why its last request failed or was refused, shown until it is used again */
  deckNotes: Map<string, string>;
  /** `guardKey`s whose guard request is in flight */
  guardSending: Set<string>;
  /** `guardKey` -> why its last guard request failed or was refused, shown until it is used again */
  guardNotes: Map<string, string>;
  /** Proposal ids whose Accept request is in flight */
  refineSending: Set<string>;
  /** Proposal id -> why its last Accept failed or was refused, shown until it is used again */
  refineNotes: Map<string, string>;
};

/** What a chat card's button has done on this desk: in flight, refused before any row stored, or sent */
export type ChatAct =
  | { state: 'sending' }
  | { state: 'refused'; note: string }
  | { state: 'sent'; status: 'pending' | 'applied'; note: string | null };

/** The desk chat's own side: which thread is on show and what has been read of the threads */
export type ChatUi = {
  /** The thread on show; null for a new one */
  selected: string | null;
  /** The item a new thread is being asked about, pinned to it once its first message is posted */
  pending: AskItem | null;
  /** Thread id -> the item it was asked about; kept on this device */
  pins: Map<string, AskItem>;
  /** Thread id -> its events read so far, oldest first, one per id */
  events: Map<string, ChatItem[]>;
  /** Thread id -> the row the last read of it answered with; shows a thread the list has not delivered yet */
  heads: Map<string, ChatThread>;
  /** Threads the function refused a message to as closed; they show closed until their row says so */
  closed: Set<string>;
  /** Threads whose read is in flight */
  loading: Set<string>;
  /** Thread id -> why its last read failed, shown until the next read succeeds */
  readErrors: Map<string, string>;
  /** A message is being posted */
  sending: boolean;
  /** Why the last post did not go through, shown until the next post */
  sendNote: string | null;
  /** Event ids of the proposals the viewer dismissed on this device; never kept */
  dismissed: Set<number>;
  /** Event id -> what its File or proposal button did */
  acts: Map<number, ChatAct>;
  /** A close, reopen or label change is in flight */
  busy: boolean;
  /** Why the last close, reopen or label change did not go through, shown until the next */
  actionNote: string | null;
  /** The message search: the query last asked (2+ characters when a call went out), what it found and whether it is in flight */
  search: ChatSearchUi;
};

export type ChatSearchUi = {
  query: string;
  hits: ChatHit[];
  loading: boolean;
  error: string | null;
};

export type DeskState = {
  data: DeskData;
  /** Ticket id -> plan progress, idea, blockers and PR */
  details: Map<string, Detail>;
  /** Ticket id -> unticked hand-off items read from the ticket's comments, ahead of the queue view */
  liveHandoffs: Map<string, string[]>;
  /** Ticket id -> the apply list items read from the same comment */
  liveApply: Map<string, ApplyItem[]>;
  /** Ticket id -> when a person answered its question or plan (the newest comment is theirs); null while it waits */
  answeredAt: Map<string, string | null>;
  /** Ticket id -> the newest comment the agent wrote on it, read when its pane opens; null when it wrote none */
  agentNotes: Map<string, AgentNote | null>;
  /** Idea id -> the discard word: the cancelled ticket's last comment */
  ideaReasons: Map<string, string>;
  /** Source -> its latest error */
  errors: Map<string, DataFailure>;
  /** The host of the last link the app refused to open, shown in the banner until a link opens */
  refusedOpen: string | null;
  ui: DeskUi;
  controls: ControlsUi;
  chat: ChatUi;
};

/** Whether any of the ticket lists has arrived */
export const bucketsLoaded = (data: DeskData): boolean =>
  STATES.some((s) => data.buckets.has(s));

export const createState = (): DeskState => ({
  data: {
    buckets: new Map(),
    closed: null,
    closedSentry: null,
    done: null,
    ideas: null,
    runs: null,
    usage: null,
    activity: null,
    hostMetrics: null,
    planUsage: null,
    usageHours: null,
    githubEvents: null,
    deployRuns: null,
    deployAppResults: null,
    sessions: null,
    deskCommands: null,
    snoozes: null,
    reviews: null,
    dismissals: null,
    gapDismissals: null,
    deskMarks: null,
    chatThreads: null,
    tenants: null,
    notices: null,
    guard: null,
    flow: null,
    suggestionCards: null,
    refinement: null,
    deck: null,
    connection: {
      live: false,
      retries: 0,
      upSince: null,
      downSince: null,
      status: null,
      nextAt: null,
      lastIssue: null
    },
    storedAt: null
  },
  details: new Map(),
  liveHandoffs: new Map(),
  liveApply: new Map(),
  answeredAt: new Map(),
  agentNotes: new Map(),
  ideaReasons: new Map(),
  errors: new Map(),
  refusedOpen: null,
  ui: {
    tree: NO_TREE_FILTER,
    treeOpen: {},
    reviewOpen: false,
    treeFinished: {},
    actFilter: 'all',
    noticeFilter: 'all',
    view: 'overview',
    queueTab: 'all',
    queueTicket: null,
    cinemaTicket: null,
    notReadyTicket: null,
    ticketsTicket: null,
    refineTicket: null,
    refineFilter: { proposalsOnly: false, project: 'all' },
    sitesTab: 'sites',
    sitesKey: null,
    agentTab: 'session',
    agentId: null,
    sentryTicket: null,
    guardArea: null,
    activityTab: 'activity',
    activityTicket: null
  },
  controls: emptyControls(null),
  chat: emptyChat()
});

/** The chat with nothing read and no thread on show */
export const emptyChat = (): ChatUi => ({
  selected: null,
  pending: null,
  pins: new Map(),
  events: new Map(),
  heads: new Map(),
  closed: new Set(),
  loading: new Set(),
  readErrors: new Map(),
  sending: false,
  sendNote: null,
  dismissed: new Set(),
  acts: new Map(),
  busy: false,
  actionNote: null,
  search: { query: '', hits: [], loading: false, error: null }
});

/** The controls with nothing in flight, aimed at `target` (null: the controls are off) */
export const emptyControls = (target: ControlsUi['target']): ControlsUi => ({
  target,
  drafts: {},
  holdDrafts: {},
  sending: new Set(),
  failed: new Map(),
  awaiting: new Map(),
  confirm: null,
  snoozing: new Set(),
  snoozeNotes: new Map(),
  dismissing: new Set(),
  dismissNotes: new Map(),
  gapDismissing: new Set(),
  gapDismissNotes: new Map(),
  reviewing: false,
  reviewNote: null,
  labelConfirm: new Map(),
  labelling: new Set(),
  labelled: new Map(),
  labelNotes: new Map(),
  mergeConfirm: new Map(),
  prSending: new Set(),
  prNotes: new Map(),
  dropSending: new Set(),
  dropNotes: new Map(),
  doneSending: new Set(),
  doneNotes: new Map(),
  recoverSending: new Set(),
  recoverNotes: new Map(),
  triageSending: new Set(),
  triageNotes: new Map(),
  ideaSending: new Set(),
  ideaNotes: new Map(),
  sentrySending: new Set(),
  sentryNotes: new Map(),
  deckSending: new Set(),
  deckNotes: new Map(),
  guardSending: new Set(),
  guardNotes: new Map(),
  refineSending: new Set(),
  refineNotes: new Map()
});
