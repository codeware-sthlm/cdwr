import type { TenantsView } from '../../tenants/status';
import type { Model } from '../model';
import { PAGES, type View } from '../state';

import { health } from './header';
import { type WaitRow, countedRows } from './waiting';

// The sidebar's rows: which page a view belongs to, its title, and the counts the rows carry. Pure.

export type Page = (typeof PAGES)[number];

export const PAGE_TITLE: Record<Page, string> = {
  overview: 'Overview',
  needs: 'Needs you',
  queue: 'Queue',
  sites: 'Sites',
  agent: 'Agent',
  database: 'Database',
  sentry: 'Sentry',
  guard: 'Guard',
  activity: 'Activity'
};

/** The sidebar row a view lights: the Ticket tree is Queue, Agent health is Agent */
export const pageOf = (view: View): Page =>
  view === 'tree' ? 'queue' : view === 'health' ? 'agent' : view;

/** A row's badge: `warn` for what waits on you, `bad` for a failure, `muted` for a plain count */
export type NavCount = { text: string; tone: 'warn' | 'bad' | 'muted' };

/** The badges the rows carry, only for what is known */
export const navCounts = (
  m: Model,
  waits: readonly WaitRow[],
  tenants: TenantsView
): Partial<Record<Page, NavCount>> => {
  const counts: Partial<Record<Page, NavCount>> = {};
  if (m.runs) {
    const needs = countedRows(waits).length;
    if (needs) counts.needs = { text: String(needs), tone: 'warn' };
    counts.queue = { text: String(m.all.length), tone: 'muted' };
    counts.sentry = { text: String(m.sentry.length), tone: 'muted' };
    const failing = health(m).failing.length;
    if (failing) counts.agent = { text: String(failing), tone: 'bad' };
  }
  if (tenants.kind === 'ready')
    counts.sites = { text: String(tenants.tenants.length), tone: 'muted' };
  // The guard could not read its config, which holds every PR
  if (m.guard?.configError) counts.guard = { text: '!', tone: 'warn' };
  return counts;
};
