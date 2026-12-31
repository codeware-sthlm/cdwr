import { describe, expect, it } from 'vitest';

import type { Json } from '../../supabase.types';
import {
  NOW as TENANTS_NOW,
  flyApp,
  payload,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { model } from '../model';
import { PAGES, createState, pagesOn } from '../state';

import { NOW, filled, ticketDesk } from './fixtures';
import { loopsOf } from './loops';
import { BARS, PAGE_TITLE, barOf, navCounts, sidebarPages, tabOf } from './nav';
import { waitRows } from './waiting';

describe('tabOf', () => {
  it.each(['phone', 'tablet'] as const)(
    'names exactly one tab of the %s bar for every view',
    (bar) => {
      const tabs: readonly string[] = [...BARS[bar].tabs, 'more'];
      for (const view of PAGES) {
        expect(tabs.filter((t) => t === tabOf(bar, view))).toHaveLength(1);
      }
    }
  );

  it('lights a tab for the view of the same name, and Decide for the pile', () => {
    for (const bar of ['phone', 'tablet'] as const)
      for (const tab of BARS[bar].tabs) expect(tabOf(bar, tab)).toBe(tab);
    expect(tabOf('phone', 'pile')).toBe('decide');
  });

  it('has the Overview, Decide and Tickets on the phone bar, the Overview carrying what waits', () => {
    expect(BARS.phone.tabs).toEqual(['overview', 'decide', 'tickets']);
    expect(BARS.phone.needs).toBe('overview');
  });

  it('lights More for the views a bar leaves out', () => {
    expect(tabOf('phone', 'platform')).toBe('more');
    expect(tabOf('phone', 'progress')).toBe('more');
    expect(tabOf('tablet', 'cinema')).toBe('more');
    expect(tabOf('tablet', 'pile')).toBe('more');
  });
});

describe('navCounts: Activity', () => {
  const m = model(createState(), NOW);
  const tenants = { kind: 'loading' } as const;
  const row = (when: string, actor = 'agent') => ({
    when,
    ticket: 'COD-1',
    actor,
    change: 'moved it'
  });
  const feed = (rows: ReturnType<typeof row>[]) => ({
    updated: '2026-10-29 12:00',
    header: '',
    dropped: '',
    rows
  });
  const mark = Date.parse('2026-10-29T10:00:00');
  const count = (activity: ReturnType<typeof feed> | null, at: number | null) =>
    navCounts(m, [], tenants, { activity, mark: at }).activity;

  it('warns with the agent rows newer than the mark', () => {
    const rows = feed([
      row('2026-10-29 09:00'),
      row('2026-10-29 10:30'),
      row('2026-10-29 11:00', 'scheduler'),
      row('2026-10-29 11:30', 'Håkan')
    ]);
    expect(count(rows, mark)).toEqual({ text: '2', tone: 'warn' });
  });

  it('shows none at zero, while loading, or with no mark', () => {
    const rows = feed([row('2026-10-29 10:00')]);
    expect(count(rows, mark)).toBeUndefined();
    expect(count(null, mark)).toBeUndefined();
    expect(count(rows, null)).toBeUndefined();
    expect(navCounts(m, [], tenants).activity).toBeUndefined();
  });

  it('caps at 99+', () => {
    const many = (n: number) =>
      feed(Array.from({ length: n }, () => row('2026-10-29 11:00')));
    expect(count(many(99), mark)?.text).toBe('99');
    expect(count(many(100), mark)?.text).toBe('99+');
  });
});

describe('navCounts: Cinema', () => {
  const tenants = { kind: 'loading' } as const;

  it('counts the ideas still to decide, and shows none at zero', () => {
    const m = model(filled(), NOW);
    expect(m.ideasPending.length).toBeGreaterThan(0);
    expect(navCounts(m, [], tenants).cinema).toEqual({
      text: String(m.ideasPending.length),
      tone: 'muted'
    });
    const s = filled();
    s.data.ideas = [];
    expect(navCounts(model(s, NOW), [], tenants).cinema).toBeUndefined();
  });
});

describe('navCounts: Tickets', () => {
  const tenants = { kind: 'loading' } as const;

  it('counts the roots the Gaps show lists, and shows none at zero', () => {
    expect(navCounts(model(ticketDesk(), NOW), [], tenants).tickets).toEqual({
      text: '1',
      tone: 'muted'
    });
    expect(
      navCounts(model(filled(), NOW), [], tenants).tickets
    ).toBeUndefined();
  });
});

describe('navCounts: Decide', () => {
  const tenants = { kind: 'loading' } as const;

  it('counts the cards of the Not ready deck, and shows none at zero', () => {
    const m = model(filled(), NOW);
    expect(
      navCounts(m, [], tenants, undefined, { notReady: 4, pile: 0 }).decide
    ).toEqual({ text: '4', tone: 'muted' });
    expect(navCounts(m, [], tenants).decide).toBeUndefined();
  });

  it('has no Waiting on me count any more', () => {
    const s = filled();
    const m = model(s, NOW);
    const counts = navCounts(m, waitRows(m, s.details, NOW), tenants);
    expect(Object.keys(counts)).not.toContain('waiting');
  });
});

describe('navCounts: Overview', () => {
  const tenants = { kind: 'loading' } as const;

  it('counts the open loops that wait on you, warn, and shows none at zero', () => {
    const s = filled();
    const m = model(s, NOW);
    const waits = waitRows(m, s.details, NOW);
    const loops = loopsOf(m, s.details, NOW, [], waits);
    const waiting = loops.filter((l) => l.group === 'waiting').length;
    expect(waiting).toBeGreaterThan(0);
    expect(
      navCounts(m, waits, tenants, undefined, undefined, loops).overview
    ).toEqual({
      text: String(waiting),
      tone: 'warn'
    });
    expect(
      navCounts(model(createState(), NOW), [], tenants).overview
    ).toBeUndefined();
  });
});

describe('navCounts: Platform and In progress', () => {
  const FAILING = {
    ok: false,
    status: 500,
    ms: null,
    reason: null,
    asleep: false,
    probe: null
  };
  const read = (apps: Json[]) =>
    tenantsView(payload([tenant('acme', { apps })]), TENANTS_NOW);

  it('counts the app lines that are not ok: bad for a down one, warn for a degraded one', () => {
    const m = model(filled(), NOW);
    const ok = [flyApp('cdwr-cms-acme', 'cms')];
    expect(navCounts(m, [], read(ok)).platform).toBeUndefined();
    expect(
      navCounts(m, [], read([flyApp('cdwr-cms-acme', 'cms', { behind: true })]))
        .platform
    ).toEqual({ text: '1', tone: 'warn' });
    expect(
      navCounts(
        m,
        [],
        read([
          flyApp('cdwr-cms-acme', 'cms', { health: FAILING }),
          flyApp('cdwr-headless-acme', 'headless', { behind: true })
        ])
      ).platform
    ).toEqual({ text: '2', tone: 'bad' });
  });

  it('shows no Platform count while the rows load', () => {
    const m = model(filled(), NOW);
    expect(navCounts(m, [], { kind: 'loading' }).platform).toBeUndefined();
  });

  it('counts the tickets the agent works on, and shows none at zero', () => {
    const s = filled();
    const unstarted = s.data.buckets.get('unstarted')?.[0];
    expect(
      navCounts(model(s, NOW), [], { kind: 'loading' }).progress
    ).toBeUndefined();
    s.data.buckets.set('started', [
      { ...unstarted, id: 'COD-20', labels: ['agent:working'] } as never
    ]);
    expect(navCounts(model(s, NOW), [], { kind: 'loading' }).progress).toEqual({
      text: '1',
      tone: 'muted'
    });
  });
});

describe('PAGE_TITLE', () => {
  it('titles every page', () => {
    expect(Object.keys(PAGE_TITLE)).toEqual([...PAGES]);
  });
});

describe('sidebarPages', () => {
  it('on a phone leaves out the phone tabs, in page order', () => {
    expect(sidebarPages('phone', 'phone')).toEqual([
      'pile',
      'platform',
      'progress',
      'chat'
    ]);
  });

  it('on a tablet leaves out the tablet tabs of the desktop pages', () => {
    expect(sidebarPages('desktop', 'tablet')).toEqual([
      'cinema',
      'chat',
      'refinement',
      'agent',
      'database',
      'sentry',
      'guard',
      'activity'
    ]);
  });

  it('with no bar lists every page of the device', () => {
    expect(sidebarPages('desktop', null)).toEqual(pagesOn('desktop'));
    expect(sidebarPages('phone', null)).toEqual(pagesOn('phone'));
  });

  it('picks the bar from the phone width and the mobile break', () => {
    expect(barOf(true, true)).toBe('phone');
    expect(barOf(false, true)).toBe('tablet');
    expect(barOf(false, false)).toBeNull();
  });
});
