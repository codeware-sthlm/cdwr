// @vitest-environment jsdom
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tenantsView } from '../../tenants/status';
import { model } from '../model';
import { type DeskState, type View, pagesOn } from '../state';
import { NOW, filled } from '../view/fixtures';
import { loopsOf } from '../view/loops';
import { sidebarPages } from '../view/nav';
import { waitRows } from '../view/waiting';

import { stubDom } from './dom-stubs';
import { Shell, type ShellActions } from './shell';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const actions = (): ShellActions => ({
  onPage: vi.fn(),
  onSettings: vi.fn(),
  onCapture: vi.fn(),
  onPause: vi.fn(),
  onTicket: vi.fn(),
  onIdea: vi.fn(),
  onQueue: vi.fn(),
  onSites: vi.fn(),
  onAgent: vi.fn(),
  onPress: vi.fn()
});

const withControls = (s: DeskState, paused = false): DeskState => {
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  const r = s.data.runs;
  if (r?.job && paused) r.job = { ...r.job, paused: true };
  return s;
};

const mount = (
  s: DeskState = filled(),
  view: View = 'overview',
  a = actions(),
  agentItem: { id: string | null; label?: string } = { id: null }
) => {
  s.ui.view = view;
  const m = model(s, NOW);
  const waits = m.runs ? waitRows(m, s.details, NOW) : [];
  const utils = render(
    <Shell
      m={m}
      state={s}
      tenants={tenantsView(s.data.tenants, NOW)}
      siteKey={s.ui.sitesKey}
      agentItem={agentItem}
      waits={waits}
      loops={m.runs ? loopsOf(m, s.details, NOW, [], waits) : []}
      now={NOW}
      fresh="Updated 14:02"
      actions={a}
    >
      <p>content</p>
    </Shell>
  );
  return { ...utils, a };
};

const row = (c: HTMLElement, page: string) =>
  c.querySelector<HTMLElement>(
    `[data-sidebar="menu-button"][data-view="${page}"]`
  );

describe('Shell sidebar', () => {
  it('has a row for each desktop page, in order, with the brand and the content beside it', () => {
    const { container } = mount();
    const rows = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-sidebar="menu-button"][data-view]'
      )
    ];
    expect(rows.map((r) => r.dataset.view)).toEqual(pagesOn('desktop'));
    expect(rows.map((r) => r.textContent)).toEqual([
      'Overview',
      'Queue',
      'Cinema',
      'Chat',
      'Tickets',
      'Refinement',
      'Sites',
      'Agent',
      'Database',
      'Sentry',
      'Guard',
      'Activity'
    ]);
    // The sidebar's name and the phone header's
    expect(screen.getAllByText('CDWR Desk')).toHaveLength(2);
    expect(screen.getByText('cdwr · production')).toBeTruthy();
    expect(screen.getByText('content')).toBeTruthy();
  });

  it.each([
    ['overview', 'overview'],
    ['sites', 'sites'],
    ['tickets', 'tickets'],
    ['agent', 'agent']
  ] as const)('lights the %s view on the %s row only', (view, page) => {
    const { container } = mount(filled(), view);
    const active = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-sidebar="menu-button"][data-active="true"]'
      )
    ].filter((r) => r.dataset.view);
    expect(active.map((r) => r.dataset.view)).toEqual([page]);
    expect(row(container, page)?.getAttribute('aria-current')).toBe('page');
  });

  it('goes to the page a row names, leaving focus on the row', () => {
    const { container, a } = mount();
    fireEvent.click(row(container, 'sentry') as HTMLElement);
    expect(a.onPage).toHaveBeenCalledWith('sentry', 'keep');
  });

  it('counts what waits on you, the open tickets and the Sentry tickets, once the queue is known', () => {
    const s = filled();
    const m = model(s, NOW);
    const { container } = mount(s);
    const count = (page: string) =>
      container.querySelector(`[data-count="${page}"]`)?.textContent;
    expect(count('queue')).toBe(String(m.all.length));
    expect(count('sentry')).toBe('0');
    expect(count('overview')).toMatch(/^[1-9]/);
    // No tenants arrived: no count on Sites
    expect(count('sites')).toBeUndefined();
  });

  it('shows no count before the runs arrive', () => {
    const s = filled();
    s.data.runs = null;
    // The ideas come from Linear, not from the runs, so Cinema has its own count
    s.data.ideas = null;
    const { container } = mount(s);
    expect(container.querySelector('[data-count]')).toBeNull();
  });

  it('opens Settings from the footer, and keeps the connection and the bot link there', () => {
    const { container, a } = mount();
    fireEvent.click(container.querySelector('#settings') as HTMLElement);
    expect(a.onSettings).toHaveBeenCalledTimes(1);
    expect(container.querySelector('#fresh')?.textContent).toBe(
      'Updated 14:02'
    );
    expect(container.querySelector('#status')).not.toBeNull();
    expect(
      container.querySelector('a[href$="/apps/codeware-agent"]')
    ).not.toBeNull();
  });

  it('has no Slack button in the footer', () => {
    const { container } = mount();
    expect(container.querySelector('[data-w="notices"]')).toBeNull();
    expect(container.textContent).not.toContain('Slack');
    expect(container.querySelector('#version')).not.toBeNull();
  });
});

describe('Shell header', () => {
  it('names the page in the breadcrumb, also for one that opens a sheet', () => {
    expect(
      mount(filled(), 'activity').container.querySelector(
        '[data-slot="breadcrumb-page"]'
      )?.textContent
    ).toBe('Activity');
  });

  it('says Queue / tab on the Queue page, and Queue / tab / ticket with a pane', () => {
    const s = filled();
    s.ui.queueTab = 'loops';
    const bare = mount(s, 'queue');
    const crumbs = (c: HTMLElement) =>
      [...c.querySelectorAll('[data-slot^="breadcrumb-"]')]
        .filter((e) => /link|page/.test(e.getAttribute('data-slot') ?? ''))
        .map((e) => e.textContent);
    expect(crumbs(bare.container)).toEqual(['Queue', 'Loops']);
    cleanup();
    const t = filled();
    t.ui.queueTab = 'table';
    t.ui.queueTicket = 'COD-3';
    const open = mount(t, 'queue');
    expect(crumbs(open.container)).toEqual(['Queue', 'On the table', 'COD-3']);
    const links = open.container.querySelectorAll<HTMLElement>(
      '[data-slot="breadcrumb-link"]'
    );
    fireEvent.click(links[0] as HTMLElement);
    expect(open.a.onQueue).toHaveBeenLastCalledWith('all');
    fireEvent.click(links[1] as HTMLElement);
    expect(open.a.onQueue).toHaveBeenLastCalledWith('table');
  });

  it('says Agent / tab on the Agent page, and Agent / tab / item with a pane', () => {
    const crumbs = (c: HTMLElement) =>
      [...c.querySelectorAll('[data-slot^="breadcrumb-"]')]
        .filter((e) => /link|page/.test(e.getAttribute('data-slot') ?? ''))
        .map((e) => e.textContent);
    const s = filled();
    s.ui.agentTab = 'hosts';
    const bare = mount(s, 'agent');
    expect(crumbs(bare.container)).toEqual(['Agent', 'Hosts']);
    cleanup();
    const t = filled();
    t.ui.agentTab = 'runs';
    t.ui.agentId = '2026-05-01T10:00:00Z';
    const open = mount(t, 'agent', actions(), {
      id: '2026-05-01T10:00:00Z',
      label: 'Run 10:00'
    });
    expect(crumbs(open.container)).toEqual(['Agent', 'Runs', 'Run 10:00']);
    const links = open.container.querySelectorAll<HTMLElement>(
      '[data-slot="breadcrumb-link"]'
    );
    fireEvent.click(links[0] as HTMLElement);
    expect(open.a.onAgent).toHaveBeenLastCalledWith('session');
    fireEvent.click(links[1] as HTMLElement);
    expect(open.a.onAgent).toHaveBeenLastCalledWith('runs');
  });

  it('falls back to the id for an item with no label', () => {
    const t = filled();
    t.ui.agentTab = 'hosts';
    t.ui.agentId = 'nuc';
    const { container } = mount(t, 'agent', actions(), { id: 'nuc' });
    expect(
      container.querySelector('[data-slot="breadcrumb-page"]')?.textContent
    ).toBe('nuc');
  });

  it('has no Refresh button', () => {
    const { container } = mount();
    expect(container.querySelector('#refresh')).toBeNull();
  });

  it('brands the header for the phone, where the sidebar trigger is hidden', () => {
    const { container } = mount();
    const header = container.querySelector('header') as HTMLElement;
    expect(header.querySelector('[data-sidebar="trigger"]')?.className).toMatch(
      /\bhidden\b.*\bmd:flex\b/
    );
    const brand = header.querySelector('.md\\:hidden');
    expect(brand?.textContent).toBe('CDWR Desk');
    expect(brand?.querySelector('img')?.getAttribute('src')).toBe(
      '/icons/icon-192.png'
    );
  });

  it('disables Pause queue without a control token', () => {
    const { container } = mount();
    expect(
      container.querySelector<HTMLButtonElement>('[data-cmd="pause"]')?.disabled
    ).toBe(true);
  });

  it('pauses with controls, and resumes while the queue is paused', () => {
    const on = mount(withControls(filled()));
    const pause =
      on.container.querySelector<HTMLButtonElement>('[data-cmd="pause"]');
    expect(pause?.textContent).toBe('Pause queue');
    fireEvent.click(pause as HTMLElement);
    expect(on.a.onPause).toHaveBeenCalledWith('pause');
    cleanup();
    const off = mount(withControls(filled(), true));
    const resume = off.container.querySelector<HTMLButtonElement>(
      '[data-cmd="resume"]'
    );
    expect(resume?.textContent).toBe('Resume queue');
    fireEvent.click(resume as HTMLElement);
    expect(off.a.onPause).toHaveBeenCalledWith('resume');
  });
});

describe('Shell search', () => {
  it('opens the command dialog from the field, Cmd+K and Ctrl+K, and closes it again on the same key', () => {
    const { container } = mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(container.querySelector('#search') as HTMLElement);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search tickets, sites…')).toBeTruthy();
    cleanup();
    for (const init of [
      { key: 'k', metaKey: true },
      { key: 'K', ctrlKey: true }
    ]) {
      mount();
      const ev = createEvent.keyDown(document.body, init);
      act(() => {
        fireEvent(document.body, ev);
      });
      expect(ev.defaultPrevented).toBe(true);
      expect(screen.getByRole('dialog')).toBeTruthy();
      act(() => {
        fireEvent.keyDown(document.body, init);
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      cleanup();
    }
  });

  it('opens from / unless a field is being typed in', () => {
    mount();
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: '/' });
    expect(screen.queryByRole('dialog')).toBeNull();
    input.remove();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('opens a ticket from the dialog and goes to a page once the dialog is gone', async () => {
    const { a } = mount();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText('Search tickets, sites…'), {
      target: { value: 'cod-5' }
    });
    fireEvent.click(screen.getAllByRole('option')[0]);
    expect(a.onTicket).toHaveBeenCalledWith('COD-5');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.click(screen.getByRole('option', { name: 'Guard' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(a.onPage).toHaveBeenCalledWith('guard'));
  });
});

describe('Shell on a phone', () => {
  beforeEach(() => stubDom(true));

  it('has the bottom bar with the Overview, Decide, Tickets and More, and the Overview carries the count of loops waiting on you', () => {
    const { container, a } = mount(filled(), 'overview');
    const bar = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      [...bar.querySelectorAll('button')].map((b) => b.dataset.tab)
    ).toEqual(['overview', 'decide', 'tickets', 'more']);
    expect(bar.querySelector('[data-count="overview"]')).not.toBeNull();
    expect(bar.querySelector('[data-count="waiting"]')).toBeNull();
    fireEvent.click(bar.querySelector('[data-tab="tickets"]') as HTMLElement);
    expect(a.onPage).toHaveBeenCalledWith('tickets', 'keep');
    expect(container.querySelector('[data-mobile="true"]')).toBeNull();
  });

  it('opens the sidebar from More, which lists the phone pages the bar leaves out', () => {
    const { a } = mount(filled(), 'overview');
    const more = screen.getByRole('button', { name: 'More' });
    fireEvent.click(more);
    const side = document.querySelector(
      '[data-sidebar="sidebar"][data-mobile="true"]'
    );
    expect(side).not.toBeNull();
    const views = [
      ...(side?.querySelectorAll<HTMLElement>('[data-view]') ?? [])
    ];
    expect(views.map((r) => r.dataset.view)).toEqual(
      sidebarPages('phone', 'phone')
    );
    expect(views.map((r) => r.textContent)).toEqual([
      'Dismiss pile',
      'Platform',
      'In progress',
      'Chat'
    ]);
    expect(side?.querySelector('[data-view="overview"]')).toBeNull();
    expect(side?.querySelector('[data-view="database"]')).toBeNull();
    fireEvent.click(side?.querySelector('[data-view="pile"]') as HTMLElement);
    expect(a.onPage).toHaveBeenCalledWith('pile', 'keep');
  });

  it('searches only the phone pages', () => {
    mount(filled(), 'overview');
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText('Search tickets, sites…'), {
      target: { value: 'guard' }
    });
    expect(screen.queryByRole('option', { name: 'Guard' })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search tickets, sites…'), {
      target: { value: 'dismiss' }
    });
    expect(screen.getByRole('option', { name: 'Dismiss pile' })).toBeTruthy();
  });

  it('closes the sidebar when Settings opens from it', async () => {
    const { a } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const side = document.querySelector(
      '[data-sidebar="sidebar"][data-mobile="true"]'
    );
    fireEvent.click(side?.querySelector('#settings') as HTMLElement);
    expect(a.onSettings).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        document.querySelector('[data-sidebar="sidebar"][data-mobile="true"]')
      ).toBeNull()
    );
  });

  it('marks the tab of the current page', () => {
    mount(filled(), 'tickets');
    const bar = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      bar.querySelector('[aria-current="page"]')?.getAttribute('data-tab')
    ).toBe('tickets');
  });
});

describe('Shell bottom bar between the phone and the desktop widths', () => {
  beforeEach(() => stubDom(false, { width: 700 }));

  it('opens the sidebar from More, which lists the desktop pages the bar leaves out', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const side = document.querySelector(
      '[data-sidebar="sidebar"][data-mobile="true"]'
    );
    expect(side).not.toBeNull();
    const views = [
      ...(side?.querySelectorAll<HTMLElement>('[data-view]') ?? [])
    ].map((r) => r.dataset.view);
    expect(views).toEqual(sidebarPages('desktop', 'tablet'));
    expect(views).toEqual([
      'cinema',
      'chat',
      'refinement',
      'agent',
      'database',
      'sentry',
      'guard',
      'activity'
    ]);
    expect(views).not.toContain('overview');
    expect(views).toContain('database');
  });

  it('keeps the four desktop pages, and the Overview carries the count of loops waiting on you', () => {
    mount();
    const bar = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      [...bar.querySelectorAll('button')].map((b) => b.dataset.tab)
    ).toEqual(['overview', 'queue', 'tickets', 'sites', 'more']);
    expect(bar.querySelector('[data-count="overview"]')).not.toBeNull();
    expect(bar.querySelector('[data-count="waiting"]')).toBeNull();
  });
});
