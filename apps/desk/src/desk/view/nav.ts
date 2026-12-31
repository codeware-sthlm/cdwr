import type { ActivityPayload } from '../../supabase';
import type { TenantsView } from '../../tenants/status';
import type { Device } from '../device';
import { type Model, agentState } from '../model';
import { PAGES, PAGE_DEVICE, type View, pagesOn } from '../state';

import { health } from './header';
import type { Loop } from './loops';
import { phoneItems, phonePlatform, phoneWaiting } from './phone';
import { unseenAgentRows } from './seen';
import { filterTree, treeContext } from './tree';
import { type WaitRow } from './waiting';

// The sidebar's rows: which page a view belongs to, its title, and the counts the rows carry. Pure.

export type Page = (typeof PAGES)[number];

export const PAGE_TITLE: Record<Page, string> = {
  overview: 'Overview',
  home: 'Home',
  waiting: 'Waiting on me',
  'not-ready': 'Not ready',
  pile: 'Dismiss pile',
  platform: 'Platform',
  progress: 'In progress',
  queue: 'Queue',
  cinema: 'Cinema',
  chat: 'Chat',
  tickets: 'Tickets',
  refinement: 'Refinement',
  sites: 'Sites',
  agent: 'Agent',
  database: 'Database',
  sentry: 'Sentry',
  guard: 'Guard',
  activity: 'Activity'
};

/** The bottom bar a width shows: a phone's, a tablet's (under the sidebar's mobile break), or none */
export type Bar = 'phone' | 'tablet';

/** The pages a device shows, from `PAGE_DEVICE` */
type PageOn<D extends Device> = {
  [P in Page]: (typeof PAGE_DEVICE)[P] extends D | 'both' ? P : never;
}[Page];

/** A bar's tabs, and the one that lists what waits on you and so carries that count in the needs look */
type BarDef<P extends Page> = { tabs: readonly P[]; needs: P };

/** The bottom bars: their tabs, each a page its device shows; More opens the sidebar with the rest */
export const BARS = {
  phone: {
    tabs: ['home', 'waiting', 'not-ready', 'tickets'],
    needs: 'waiting'
  },
  tablet: {
    tabs: ['overview', 'queue', 'tickets', 'sites'],
    needs: 'overview'
  }
} as const satisfies {
  phone: BarDef<PageOn<'phone'>>;
  tablet: BarDef<PageOn<'desktop'>>;
};

/** The bar for the phone width and the sidebar's mobile break, or null where the sidebar shows everything */
export const barOf = (phone: boolean, mobile: boolean): Bar | null =>
  phone ? 'phone' : mobile ? 'tablet' : null;

/** The tab a view lights: one of its bar's tabs, or More for a view the sidebar holds */
export type TabOf = Page | 'more';

type BarTab<B extends Bar> = (typeof BARS)[B]['tabs'][number] | 'more';

/** A view a bar has no tab of, but whose page belongs to one of its tabs; every other view the bar leaves out lights More */
const PARENT_TAB: { [B in Bar]: Partial<Record<View, BarTab<B>>> } = {
  phone: { pile: 'not-ready' },
  tablet: {}
};

/** The tab of a bar that a view lights */
export const tabOf = (bar: Bar, view: View): TabOf => {
  const tabs: readonly View[] = BARS[bar].tabs;
  return tabs.includes(view) ? view : (PARENT_TAB[bar][view] ?? 'more');
};

/** The sidebar's pages: the device's own, less the tabs its bar already shows */
export const sidebarPages = (device: Device, bar: Bar | null): Page[] => {
  const tabs: readonly Page[] = bar ? BARS[bar].tabs : [];
  return pagesOn(device).filter((page) => !tabs.includes(page));
};

/** A row's badge: `warn` for what waits on you, `bad` for a failure, `muted` for a plain count */
export type NavCount = { text: string; tone: 'warn' | 'bad' | 'muted' };

/** What the Activity row counts from: the feed and the seen mark in ms; either null while unknown */
export type ActivitySeen = {
  activity: ActivityPayload | null;
  mark: number | null;
};

/** The most the Activity badge counts to */
const UNSEEN_MAX = 99;

/** The badges the rows carry, only for what is known */
export const navCounts = (
  m: Model,
  waits: readonly WaitRow[],
  tenants: TenantsView,
  seen: ActivitySeen = { activity: null, mark: null },
  deck: { notReady: number; pile: number } = { notReady: 0, pile: 0 },
  /** Every open loop, which the page works out once a render */
  loops: readonly Loop[] = []
): Partial<Record<Page, NavCount>> => {
  const counts: Partial<Record<Page, NavCount>> = {};
  // The cards of the Not ready deck, and the tickets in the Dismiss pile
  if (deck.notReady)
    counts['not-ready'] = { text: String(deck.notReady), tone: 'muted' };
  if (deck.pile) counts.pile = { text: String(deck.pile), tone: 'muted' };
  if (m.runs) {
    // The loops that wait on you, which the Overview lists
    const needs = loops.filter((l) => l.group === 'waiting').length;
    if (needs) counts.overview = { text: String(needs), tone: 'warn' };
    // Only what you must act on; what the agent handles itself is no count
    const waiting = phoneWaiting(phoneItems(m, waits, tenants)).count;
    if (waiting) counts.waiting = { text: String(waiting), tone: 'warn' };
    counts.queue = { text: String(m.all.length), tone: 'muted' };
    counts.sentry = { text: String(m.sentry.length), tone: 'muted' };
    // The roots the tree's Gaps show lists; none at zero
    const gaps = filterTree(
      m.tree,
      { show: 'gaps', finished: false },
      treeContext(m)
    ).length;
    if (gaps) counts.tickets = { text: String(gaps), tone: 'muted' };
    const failing = health(m).failing.length;
    if (failing) counts.agent = { text: String(failing), tone: 'bad' };
  }
  // The ideas still to decide
  if (m.ideasPending.length)
    counts.cinema = { text: String(m.ideasPending.length), tone: 'muted' };
  if (tenants.kind === 'ready')
    counts.sites = { text: String(tenants.tenants.length), tone: 'muted' };
  // The app lines that are down or degraded; a motion is not known here, so it never counts
  const platform = phonePlatform(tenants, [], m.sentry);
  if (platform.kind === 'ready' && platform.healthy < platform.total)
    counts.platform = {
      text: String(platform.total - platform.healthy),
      tone: platform.lines.some((l) => l.state === 'down') ? 'bad' : 'warn'
    };
  // The tickets the agent works on
  const working = m.all.filter((i) => agentState(i) === 'working').length;
  if (working) counts.progress = { text: String(working), tone: 'muted' };
  // What the agent did since the Activity page was last shown; a fresh device, with no mark, shows none
  const unseen = unseenAgentRows(seen.activity, seen.mark);
  if (unseen)
    counts.activity = {
      text: unseen > UNSEEN_MAX ? `${UNSEEN_MAX}+` : String(unseen),
      tone: 'warn'
    };
  // The guard could not read its config, which holds every PR
  if (m.guard?.configError) counts.guard = { text: '!', tone: 'warn' };
  return counts;
};
