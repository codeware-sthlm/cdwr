// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Adapter } from '../data';
import { payload, shared, tenant } from '../tenants/fixtures';

import {
  closePane,
  hideSheet,
  openStartHash,
  openTicket,
  openTicketSheet,
  selectSite,
  setSettingsOpener,
  sheetActions,
  showAgent,
  showPage,
  showQueue,
  showSheet,
  showSites,
  start,
  store
} from './actions';
import { App } from './app';
import { stubDom } from './components/dom-stubs';
import { PANE_TITLE } from './constants';
import { createState } from './state';
import type { QueueTreeNode } from './types';
import {
  down,
  filled,
  gap,
  runs,
  sentryIssue,
  sentryReport,
  view
} from './view/fixtures';

const note = vi.hoisted(() => ({ loadNote: vi.fn() }));

// The loader's reads are not this file's to make; its calls are
vi.mock('./load', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./load')>()),
  createLoader: () => ({
    watchAll: vi.fn(),
    refresh: vi.fn(),
    stop: vi.fn(),
    loadNote: note.loadNote
  })
}));

beforeEach(() => {
  note.loadNote.mockClear();
  // jsdom has no matchMedia, ResizeObserver or scrollIntoView: the sheet, the sidebar and the search read them
  stubDom();
  // A test that loads the filled desk leaves it behind
  if (store.state.data.runs) Object.assign(store.state, createState());
  store.state.ui.view = 'overview';
  store.state.ui.queueTab = 'all';
  store.state.ui.queueTicket = null;
  store.state.ui.sitesTab = 'sites';
  store.state.ui.sitesKey = null;
  store.state.ui.agentTab = 'session';
  store.state.ui.agentId = null;
  store.state.data.tenants = null;
  store.state.ui.openSheet = null;
  store.state.ui.ticket = null;
  window.history.replaceState(null, '', '/');
  localStorage.removeItem('aq-view');
});

afterEach(() => {
  // Each test starts from one page: a mounted App keeps listening to the store
  cleanup();
  vi.unstubAllGlobals();
});

/** The store holds the filled desk, and the start time of its one run */
const loaded = (): string => {
  Object.assign(store.state, createState(), filled());
  return store.state.data.runs?.rows[0]?.started ?? '';
};

describe('App', () => {
  it('waits for settings without an adapter, with the header buttons', () => {
    const { container } = render(<App />);
    expect(container.querySelector('#fresh')?.textContent).toBe(
      'Waiting for settings'
    );
    expect(container.querySelector('#refresh')).not.toBeNull();
    expect(container.querySelector('#settings')).not.toBeNull();
  });

  it('draws the shell: the sidebar with the brand, the breadcrumb and the header tools', () => {
    const { container } = render(<App />);
    expect(screen.getByText('CDWR Desk')).toBeTruthy();
    expect(
      container.querySelector('header [data-slot="breadcrumb-page"]')
        ?.textContent
    ).toBe('Overview');
    expect(container.querySelector('#search')).not.toBeNull();
    for (const id of ['refresh', 'settings']) {
      const b = container.querySelector(`#${id}`);
      expect(b?.querySelector('svg')).not.toBeNull();
    }
    expect(
      container.querySelector('#refresh')?.getAttribute('aria-label')
    ).toBe('Refresh');
    expect(
      container.querySelector('a[href$="/apps/codeware-agent"]')
    ).not.toBeNull();
    expect(container.querySelector('main#overview')).not.toBeNull();
  });

  it("draws the Overview first, and opens a widget's page from its card", () => {
    const { container } = render(<App />);
    expect(
      [...container.querySelectorAll('main#overview [data-widget]')].map((w) =>
        w.getAttribute('data-widget')
      )
    ).toEqual(['sites', 'database', 'sentry', 'agent']);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-widget="sites"] a') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('sites');
    expect(window.location.hash).toBe('#/sites');
    expect(container.querySelector('main#sites')).not.toBeNull();
  });

  it('opens the Needs you page on its sidebar row, on the Queue page and its Needs you tab', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-view="needs"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('needs');
    expect(store.state.ui.queueTab).toBe('needs');
    expect(store.state.ui.openSheet).toBeNull();
    expect(window.location.hash).toBe('#/needs');
    expect(container.querySelector('main#queue')).not.toBeNull();
    expect(
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view')
    ).toBe('needs');
  });

  it('opens the Activity page from its sidebar row, with no sheet', () => {
    const { container } = render(<App />);
    const row = container.querySelector(
      '[data-view="activity"]'
    ) as HTMLElement;
    act(() => {
      fireEvent.click(row);
    });
    expect(store.state.ui.view).toBe('activity');
    expect(store.state.ui.openSheet).toBeNull();
    expect(window.location.hash).toBe('#/activity');
    expect(container.querySelector('main#activity')).not.toBeNull();
  });

  it.each([
    ['activity', '#/activity'],
    ['notices', '#/activity/notices']
  ] as const)(
    'opens the %s sheet id as a tab of the Activity page',
    (id, hash) => {
      render(<App />);
      act(() => showSheet(id));
      expect(store.state.ui.openSheet).toBeNull();
      expect(store.state.ui.view).toBe('activity');
      expect(store.state.ui.activityTab).toBe(id);
      expect(window.location.hash).toBe(hash);
    }
  );

  it.each([
    ['#/sentry/COD-9', 'sentry', 'sentryTicket', 'COD-9'],
    ['#/guard/cms', 'guard', 'guardArea', 'cms'],
    ['#guard', 'guard', 'guardArea', null],
    ['#/activity/notices/COD-4', 'activity', 'activityTicket', 'COD-4'],
    ['#notices', 'activity', 'activityTicket', null]
  ] as const)('opens %s on its page and pane', (hash, view, field, value) => {
    window.history.replaceState(null, '', '/' + hash);
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe(view);
    expect(store.state.ui[field]).toBe(value);
    expect(store.state.ui.openSheet).toBeNull();
  });

  it('keeps the page when a sheet that is not its own closes', () => {
    render(<App />);
    act(() => showPage('agent', false));
    act(() => showSheet('review'));
    act(() => hideSheet());
    expect(store.state.ui.view).toBe('agent');
  });

  it('calls the settings opener from the Settings button', () => {
    const opener = vi.fn();
    setSettingsOpener(opener);
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#settings') as HTMLElement);
    expect(opener).toHaveBeenCalledTimes(1);
  });

  it('opens the Sites page named by the start hash, and from an old #tenants link', () => {
    for (const hash of ['#/sites', '#platform', '#tenants']) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      expect(container.querySelector('main#overview')).not.toBeNull();
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('sites');
      expect(container.querySelector('main#sites')).not.toBeNull();
      expect(container.querySelector('main#overview')).toBeNull();
      cleanup();
      act(() => showPage('overview', false));
    }
  });

  it('opens the Hosts tab of Agent from #health and from an old #nuc link', () => {
    for (const hash of ['#health', '#nuc']) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('agent');
      expect(store.state.ui.agentTab).toBe('hosts');
      expect(store.state.ui.agentId).toBeNull();
      expect(container.querySelector('main#agent')).not.toBeNull();
      expect(
        container
          .querySelector('[data-tab="hosts"]')
          ?.getAttribute('data-state')
      ).toBe('active');
      cleanup();
      act(() => showPage('overview', false));
    }
  });

  it('opens the pane of the run a start hash names, and writes the hash back', () => {
    const started = loaded();
    const hash = `#/agent/runs/${encodeURIComponent(started)}`;
    window.history.replaceState(null, '', '/' + hash);
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('agent');
    expect(store.state.ui.agentTab).toBe('runs');
    expect(store.state.ui.agentId).toBe(started);
    expect(container.querySelector('[aria-label^="Run "]')).not.toBeNull();
    expect(window.location.hash).toBe(hash);
    expect(
      container.querySelector('[data-slot="breadcrumb-page"]')?.textContent
    ).toBe('2026-10-29 11:50');
  });

  it('opens the pane of the host a start hash names', () => {
    loaded();
    window.history.replaceState(null, '', '/#/agent/hosts/nuc');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.agentTab).toBe('hosts');
    expect(store.state.ui.agentId).toBe('nuc');
    expect(container.querySelector('[aria-label="Host nuc"]')).not.toBeNull();
  });

  it('draws no pane for a run or host that is not there, and Escape leaves the page alone', () => {
    loaded();
    window.history.replaceState(null, '', '/#/agent/runs/nowhere');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(container.querySelector('[aria-label^="Run "]')).toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('agent');
    expect(store.state.ui.agentId).toBe('nowhere');
  });

  it('closes a run pane on Escape and focuses its row again', () => {
    const started = loaded();
    const { container } = render(<App />);
    act(() => showAgent('runs', started, false));
    expect(container.querySelector('[aria-label^="Run "]')).not.toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('agent');
    expect(store.state.ui.agentTab).toBe('runs');
    expect(store.state.ui.agentId).toBeNull();
    expect(container.querySelector('[aria-label^="Run "]')).toBeNull();
    expect(window.location.hash).toBe('#/agent/runs');
    expect(document.activeElement?.id).toBe(`agent-row-${started}`);
  });

  it('opens a run from its row, and a host from its row', () => {
    const started = loaded();
    const { container } = render(<App />);
    act(() => showAgent('runs', null, false));
    act(() => {
      fireEvent.click(container.querySelector('[data-run]') as HTMLElement);
    });
    expect(store.state.ui.agentId).toBe(started);
    act(() => showAgent('hosts', null, false));
    act(() => {
      fireEvent.click(container.querySelector('[data-host]') as HTMLElement);
    });
    expect(store.state.ui.agentId).toBe('nuc');
  });

  it('goes to Queue from Open COD-n on a run pane', () => {
    const started = loaded();
    const { container } = render(<App />);
    act(() => showAgent('runs', started, false));
    act(() => {
      fireEvent.click(
        container.querySelector('[data-ticket="COD-1"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTicket).toBe('COD-1');
  });

  it('opens the Sites page kept for this device when the start hash names none', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => {
      store.state.ui.view = 'overview';
    });
    window.history.replaceState(null, '', '/');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('sites');
    expect(container.querySelector('main#sites')).not.toBeNull();
  });

  it('opens Sites from the value stored before the pages, and ignores any other', () => {
    render(<App />);
    localStorage.setItem('aq-view', 'platform');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('sites');
    act(() => showPage('overview', false));
    localStorage.setItem('aq-view', 'agent');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('overview');
  });

  it('opens the page named by #/<page>, with the sheet of a page that opens one', () => {
    const cases = [
      ['#/queue', 'queue', null, 'main#queue'],
      ['#/database', 'database', null, 'main#database'],
      ['#/guard', 'guard', null, 'main#guard'],
      ['#/needs', 'needs', null, 'main#queue'],
      ['#/activity', 'activity', null, 'main#activity'],
      ['#/sentry', 'sentry', null, 'main#sentry'],
      ['#/agent', 'agent', null, 'main#agent']
    ] as const;
    for (const [hash, view, sheet, selector] of cases) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe(view);
      expect(store.state.ui.openSheet).toBe(sheet);
      expect(container.querySelector(selector)).not.toBeNull();
      act(() => {
        hideSheet();
        showPage('overview', false);
      });
      cleanup();
    }
  });

  it.each([
    ['#/queue', 'queue', 'all', null, '#/queue'],
    ['#/queue/next', 'queue', 'next', null, '#/queue/next'],
    ['#/queue/needs', 'needs', 'needs', null, '#/needs'],
    [
      '#/queue/flight/COD-3',
      'queue',
      'flight',
      'COD-3',
      '#/queue/flight/COD-3'
    ],
    ['#/queue/needs/COD-3', 'needs', 'needs', 'COD-3', '#/queue/needs/COD-3'],
    [
      '#/queue/ideas/cod-50',
      'queue',
      'ideas',
      'COD-50',
      '#/queue/ideas/COD-50'
    ],
    ['#tree', 'queue', 'tree', null, '#/queue/tree'],
    ['#ticket/COD-1', 'queue', 'all', 'COD-1', '#/queue/all/COD-1'],
    ['#ticket/cod-12', 'queue', 'all', 'COD-12', '#/queue/all/COD-12']
  ] as const)(
    'opens %s on the %s view, tab %s and pane %s, and writes %s',
    (hash, view, tab, ticket, written) => {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe(view);
      expect(store.state.ui.queueTab).toBe(tab);
      expect(store.state.ui.queueTicket).toBe(ticket);
      expect(store.state.ui.openSheet).toBeNull();
      expect(window.location.hash).toBe(written);
      expect(container.querySelector('main#queue')).not.toBeNull();
    }
  );

  it('opens nothing for a bare #ticket', () => {
    window.history.replaceState(null, '', '/#ticket');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('overview');
    expect(store.state.ui.queueTicket).toBeNull();
  });

  it('opens the old #guard link on the Guard page', () => {
    window.history.replaceState(null, '', '/#guard');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('guard');
    expect(container.querySelector('main#guard')).not.toBeNull();
  });

  it('lets a start hash win over the kept view', () => {
    localStorage.setItem('aq-view', 'platform');
    window.history.replaceState(null, '', '/#before');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('overview');
    expect(store.state.ui.openSheet).toBe('before');
    act(() => hideSheet());
    window.history.replaceState(null, '', '/#health');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('agent');
    expect(store.state.ui.agentTab).toBe('hosts');
  });

  it('keeps Agent and Sites for the next visit, but not the tree', () => {
    render(<App />);
    act(() => showPage('sites', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => showPage('tree', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => showPage('agent', false));
    expect(localStorage.getItem('aq-view')).toBe('agent');
  });

  it('opens the tree view named by the start hash, also from an old sheet link', () => {
    window.history.replaceState(null, '', '/#tree');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(container.querySelector('main#queue')).not.toBeNull();
    expect(container.querySelector('main#overview')).toBeNull();
    expect(store.state.ui.openSheet).toBeNull();
  });

  it('stays on the tree and on the Guard at Escape', () => {
    render(<App />);
    for (const [view, shown] of [
      ['tree', 'queue'],
      ['guard', 'guard']
    ] as const) {
      act(() => showPage(view, false));
      act(() => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(store.state.ui.view).toBe(shown);
    }
  });

  it('focuses the title of the page it goes to, desk pages too', () => {
    render(<App />);
    act(() => showPage('tree'));
    expect(document.activeElement?.id).toBe('queue-title');
    act(() => showPage('overview'));
    expect(document.activeElement?.id).toBe('overview-title');
    act(() => showPage('sentry'));
    expect(document.activeElement?.id).toBe('sentry-title');
    act(() => showPage('agent'));
    expect(document.activeElement?.id).toBe('agent-title');
  });

  it('opens the ticket tree from the Queue row', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-view="queue"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('queue');
    expect(window.location.hash).toBe('#/queue');
    expect(container.querySelector('main#queue')).not.toBeNull();
  });

  it('opens Sites from the sidebar and leaves focus on the row, which then jumps to no other row', () => {
    const { container } = render(<App />);
    const sites = container.querySelector('[data-view="sites"]') as HTMLElement;
    act(() => sites.focus());
    act(() => {
      fireEvent.click(sites);
    });
    expect(store.state.ui.view).toBe('sites');
    expect(window.location.hash).toBe('#/sites');
    expect(container.querySelector('main#sites')).not.toBeNull();
    expect(container.querySelector('#cards')).toBeNull();
    expect(document.activeElement).toBe(sites);
    expect(sites.getAttribute('aria-current')).toBe('page');
    const agent = container.querySelector('[data-view="agent"]') as HTMLElement;
    act(() => agent.focus());
    act(() => {
      fireEvent.click(agent);
    });
    expect(document.activeElement).toBe(agent);
    expect(store.state.ui.view).toBe('agent');
    expect(window.location.hash).toBe('#/agent');
    expect(container.querySelector('main#agent')).not.toBeNull();
    expect(container.querySelector('#cards')).toBeNull();
  });

  it('keeps the shell on Sites: the connection line, the search and the breadcrumb', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    expect(container.querySelector('#status .conn')).not.toBeNull();
    expect(container.querySelector('#search')).not.toBeNull();
    expect(
      container.querySelector('[data-slot="breadcrumb-page"]')?.textContent
    ).toBe('Sites');
  });

  it('treats a site key that names no row as no pane, until the row loads', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    act(() => selectSite('acme'));
    const crumbs = () =>
      [...container.querySelectorAll('[data-slot="breadcrumb-page"]')].map(
        (e) => e.textContent
      );
    expect(container.querySelector('[aria-label="Site ACME"]')).toBeNull();
    expect(crumbs()).toEqual(['Sites']);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('sites');
    expect(store.state.ui.sitesKey).toBe('acme');
    act(() => {
      store.state.data.tenants = payload([tenant('acme'), shared()]);
      store.notify();
    });
    expect(container.querySelector('[aria-label="Site ACME"]')).not.toBeNull();
    expect(crumbs()).toEqual(['acme']);
  });

  it('keeps the Agent row current on the Hosts tab, and Queue on the tree', () => {
    const { container } = render(<App />);
    const current = () =>
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view');
    act(() => showAgent('hosts', null, false));
    expect(current()).toBe('agent');
    act(() => showPage('tree', false));
    expect(current()).toBe('queue');
  });

  it('opens the sheet named by the start hash', () => {
    window.history.replaceState(null, '', '/#before');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.openSheet).toBe('before');
    expect(
      screen.getByRole('dialog', {
        name: 'Waiting on you, furthest along first'
      })
    ).not.toBeNull();
  });

  it('writes the pane of a ticket into the hash, on the tab on show', () => {
    render(<App />);
    act(() => openTicket('COD-5'));
    expect(window.location.hash).toBe('#/queue/all/COD-5');
    expect(store.state.ui.openSheet).toBeNull();
    act(() => showPage('queue', false, { tab: 'next', ticket: null }));
    act(() => openTicket('COD-6'));
    expect(window.location.hash).toBe('#/queue/next/COD-6');
    act(() => showPage('overview', false));
    expect(window.location.hash).toBe('');
  });

  it('opens a ticket from a sheet in the pane, closing the sheet', () => {
    render(<App />);
    act(() => showSheet('activity'));
    act(() => openTicket('COD-5'));
    expect(store.state.ui.openSheet).toBeNull();
    expect(store.state.ui.queueTicket).toBe('COD-5');
  });

  it('leaves no stale opener when a ticket opens in the pane over the Ticket sheet', async () => {
    const { container } = render(<App />);
    const refresh = container.querySelector('#refresh') as HTMLElement;
    act(() => refresh.focus());
    act(() => openTicketSheet('COD-5'));
    act(() => openTicket('COD-6'));
    expect(store.state.ui.openSheet).toBeNull();
    expect(window.location.hash).toBe('#/queue/all/COD-6');
    await waitFor(() => expect(document.activeElement).toBe(refresh));
    // The next one, opened without focus, has no opener to go back to
    act(() => openTicketSheet('COD-7', false));
    act(() => hideSheet());
    await waitFor(() =>
      expect(document.activeElement).toBe(container.querySelector('#search'))
    );
  });

  it('keeps the Ticket sheet for the links inside the sheets, written as #ticket/COD-n', () => {
    render(<App />);
    act(() => sheetActions.onTicket('COD-5'));
    expect(store.state.ui.openSheet).toBe('ticket');
    expect(screen.getByRole('dialog', { name: 'COD-5' })).not.toBeNull();
    expect(window.location.hash).toBe('#ticket/COD-5');
    act(() => hideSheet());
    expect(window.location.hash).toBe('');
  });

  it('gives focus back to what opened the Ticket sheet, else to the search field', async () => {
    const { container } = render(<App />);
    const refresh = container.querySelector('#refresh') as HTMLElement;
    act(() => refresh.focus());
    act(() => openTicketSheet('COD-5'));
    act(() => hideSheet());
    await waitFor(() => expect(document.activeElement).toBe(refresh));
    // One opened without focus, as a start hash does, has no opener
    act(() => openTicketSheet('COD-6', false));
    act(() => hideSheet());
    await waitFor(() =>
      expect(document.activeElement).toBe(container.querySelector('#search'))
    );
  });

  it('keeps the tree view on Escape in the search dialog', () => {
    const { container } = render(<App />);
    act(() => showPage('tree', false));
    fireEvent.click(container.querySelector('#search') as HTMLElement);
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'COD-1' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelector('main#queue')).not.toBeNull();
  });

  it('stays on Sites and on Agent at Escape', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('sites');
    expect(container.querySelector('main#sites')).not.toBeNull();
    act(() => showPage('agent', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('agent');
  });

  it('focuses the Agent title when a tab of it opens', () => {
    render(<App />);
    act(() => showAgent('hosts'));
    expect(document.activeElement?.id).toBe('agent-title');
  });

  it('focuses the Sites title when it is reached from a link on the page', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-widget="sites"] a') as HTMLElement
      );
    });
    expect(document.activeElement?.id).toBe('sites-title');
  });

  it('draws no cards on the Agent page, which has tabs instead', () => {
    loaded();
    const { container } = render(<App />);
    act(() => showPage('agent', false));
    expect(container.querySelector('#cards')).toBeNull();
    expect(container.querySelector('article[data-w]')).toBeNull();
    expect(container.querySelectorAll('main#agent [data-tab]')).toHaveLength(8);
  });
});

describe('App problems', () => {
  const load = (view: 'overview' | 'sentry' | 'sites' | 'agent'): void => {
    Object.assign(store.state, createState(), down(filled()));
    store.state.ui.view = view;
  };

  it.each(['overview', 'sentry', 'sites'] as const)(
    'goes to Agent from See problems on %s, where the problems are drawn',
    (view) => {
      load(view);
      const { container } = render(<App />);
      expect(container.querySelector('#problems')).toBeNull();
      act(() => {
        fireEvent.click(screen.getByText('See problems'));
      });
      expect(store.state.ui.view).toBe('agent');
      expect(container.querySelector('#problems')).not.toBeNull();
    }
  );

  it('stays on Agent from See problems there', () => {
    load('agent');
    render(<App />);
    act(() => {
      fireEvent.click(screen.getByText('See problems'));
    });
    expect(store.state.ui.view).toBe('agent');
  });
});

describe('App Sentry', () => {
  /** The filled desk, with a sentry ticket and its read report when asked */
  const load = (withSentry: boolean): void => {
    const s = filled();
    if (withSentry) {
      s.data.buckets.set('started', [sentryIssue('COD-9', 'CMS-2Z')]);
      s.details.set('COD-9', {
        steps: 0,
        done: 0,
        next: null,
        idea: null,
        sentry: sentryReport(),
        blockedBy: [],
        pr: null,
        prAt: null
      });
    }
    Object.assign(store.state, createState(), s);
    store.state.ui.view = 'sentry';
  };

  it('lists the sentry tickets on the Sentry page, with their report and links', () => {
    load(true);
    const { container } = render(<App />);
    const section = container.querySelector('main#sentry');
    const row = section?.querySelector('#sentry-row-COD-9');
    expect(row?.textContent).toContain('bug');
    expect(row?.textContent).toContain('CMS-2Z');
    expect(row?.textContent).toContain('acme');
    expect(row?.textContent).toContain('cdwr-cms@1.2.3');
    expect(row?.textContent).toContain('Ready it (agent:ready) or cancel it');
    expect(
      Array.from(row?.querySelectorAll('a') ?? []).map((a) => [
        a.textContent,
        a.getAttribute('href')
      ])
    ).toEqual([
      ['COD-9', 'https://linear.app/codeware/issue/COD-9'],
      ['Sentry', 'https://codeware.sentry.io/issues/123/']
    ]);
  });

  it('says so on the Sentry page without a sentry ticket', () => {
    load(false);
    const { container } = render(<App />);
    expect(container.querySelector('#cards')).toBeNull();
    expect(container.querySelector('main#sentry tbody tr')).toBeNull();
    expect(screen.getByText('No Sentry tickets')).not.toBeNull();
  });

  it('keeps the Needs you count as it is with a sentry ticket', () => {
    const count = (withSentry: boolean): string | null | undefined => {
      load(withSentry);
      store.state.ui.view = 'overview';
      const { container, unmount } = render(<App />);
      const n = container.querySelector(
        '[aria-label="Needs you"] [data-slot="badge"]'
      )?.textContent;
      unmount();
      return n;
    };
    const without = count(false);
    expect(without).toMatch(/^[1-9]/);
    expect(count(true)).toBe(without);
  });

  it('opens the ticket pane from a row, and Escape closes it', () => {
    load(true);
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('#sentry-row-COD-9') as HTMLElement
      );
    });
    expect(store.state.ui.openSheet).toBeNull();
    expect(store.state.ui.sentryTicket).toBe('COD-9');
    expect(window.location.hash).toBe('#/sentry/COD-9');
    expect(container.querySelector(`#${PANE_TITLE}`)).not.toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.sentryTicket).toBeNull();
    expect(window.location.hash).toBe('#/sentry');
  });
});

describe('App Show in tree', () => {
  const node = (
    ticket: string,
    over: Partial<QueueTreeNode> = {}
  ): QueueTreeNode => ({
    ticket,
    title: `Title of ${ticket}`,
    state: 'started',
    label: null,
    pr: null,
    position: null,
    waiting: false,
    blockers: [],
    gaps: [],
    children: [],
    ...over
  });

  /** A root with a queued child that holds a gap, and the audit's stale-claim gap on the child */
  const load = (): void => {
    const s = filled();
    s.data.runs = runs(
      view({
        audit: [gap('COD-1', 'stale-claim')],
        tree: [
          node('COD-10', {
            position: 1,
            children: [
              node('COD-1', {
                position: 1,
                label: 'agent:ready',
                gaps: [{ kind: 'stale-claim', candidate: false }]
              }),
              node('COD-11')
            ]
          })
        ]
      })
    );
    Object.assign(store.state, s);
  };

  const scrollIntoView = vi.fn();

  beforeEach(() => {
    // jsdom has no scrollIntoView, which a revealed row calls
    Element.prototype.scrollIntoView = scrollIntoView;
    scrollIntoView.mockClear();
    Object.assign(store.state, createState());
    store.state.ui.view = 'overview';
    load();
  });

  afterEach(() => {
    Object.assign(store.state, createState());
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  const showButton = (): HTMLElement =>
    document.querySelector('[data-tree="COD-1"]') as HTMLElement;

  it('closes the sheet, opens the closed root and focuses the ticket row once the sheet has closed', async () => {
    // The viewer closed the root by hand
    store.state.ui.treeOpen = { 'COD-10': false };
    const { container } = render(<App />);
    act(() => showSheet('before'));
    expect(screen.getByRole('dialog')).not.toBeNull();
    act(() => {
      fireEvent.click(showButton());
    });
    expect(store.state.ui.openSheet).toBeNull();
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTab).toBe('tree');
    expect(store.state.ui.treeOpen['COD-10']).toBe(true);
    expect(
      container.querySelector('button[aria-label="Collapse COD-10 sub-issues"]')
    ).not.toBeNull();
    expect(container.querySelector('#tree-row-COD-1')).not.toBeNull();
    await waitFor(() => {
      const row = container.querySelector('#tree-row-COD-1');
      expect(row).not.toBeNull();
      expect(document.activeElement).toBe(row);
    });
    const row = container.querySelector('#tree-row-COD-1') as HTMLElement;
    expect(row.hasAttribute('data-shown')).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    // The mark goes with the focus
    act(() => row.blur());
    expect(row.hasAttribute('data-shown')).toBe(false);
  });

  it('opens a root that starts collapsed because it is finished in full', async () => {
    const s = filled();
    s.data.runs = runs(
      view({
        audit: [gap('COD-1', 'stale-claim')],
        tree: [
          node('COD-10', {
            state: 'completed',
            children: [node('COD-1', { state: 'completed' })]
          })
        ]
      })
    );
    Object.assign(store.state, s);
    // Closed shows the finished root, so the filter does not hide it
    store.state.ui.tree = { closed: true, gaps: false, unqueued: false };
    const { container } = render(<App />);
    act(() => showSheet('before'));
    act(() => {
      fireEvent.click(showButton());
    });
    expect(store.state.ui.treeOpen['COD-10']).toBe(true);
    expect(container.querySelector('#tree-row-COD-1')).not.toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        container.querySelector('#tree-row-COD-1')
      )
    );
  });

  it('turns off only the Not queued filter that hides the root, and keeps the others', async () => {
    store.state.ui.tree = { closed: true, gaps: true, unqueued: true };
    const { container } = render(<App />);
    act(() => showSheet('before'));
    act(() => {
      fireEvent.click(showButton());
    });
    expect(store.state.ui.tree).toEqual({
      closed: true,
      gaps: true,
      unqueued: false
    });
    expect(
      container
        .querySelector('[data-filter="unqueued"]')
        ?.getAttribute('aria-pressed')
    ).toBe('false');
    expect(
      container
        .querySelector('[data-filter="gaps"]')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        container.querySelector('#tree-row-COD-1')
      )
    );
  });

  it('focuses the row at once when no sheet is open', () => {
    const { container } = render(<App />);
    expect(store.state.ui.openSheet).toBeNull();
    act(() => sheetActions.wait.showInTree('COD-1'));
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTab).toBe('tree');
    const row = container.querySelector('#tree-row-COD-1');
    expect(document.activeElement).toBe(row);
    expect(row?.hasAttribute('data-shown')).toBe(true);
  });
});

describe('App Queue page', () => {
  beforeEach(() => {
    Object.assign(store.state, filled());
    store.state.ui.view = 'overview';
  });

  afterEach(() => {
    Object.assign(store.state, createState());
  });

  const row = (c: HTMLElement, ticket: string): HTMLElement =>
    c.querySelector(`tr[data-ticket="${ticket}"]`) as HTMLElement;

  it('selects a ticket from its row into the hash, and shows its pane', () => {
    const { container } = render(<App />);
    act(() => showPage('queue', false));
    expect(window.location.hash).toBe('#/queue');
    act(() => {
      fireEvent.click(row(container, 'COD-2'));
    });
    expect(store.state.ui.queueTicket).toBe('COD-2');
    expect(window.location.hash).toBe('#/queue/all/COD-2');
    expect(
      screen.getByRole('complementary', { name: 'Ticket COD-2' })
    ).not.toBeNull();
    expect(
      container.querySelector('header [data-slot="breadcrumb-page"]')
        ?.textContent
    ).toBe('COD-2');
  });

  it('clears the pane from its close button, its back button and Escape', () => {
    const { container } = render(<App />);
    act(() => showQueue('all', 'COD-1', false));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    });
    expect(store.state.ui.queueTicket).toBeNull();
    expect(window.location.hash).toBe('#/queue');
    expect(screen.queryByRole('complementary')).toBeNull();
    act(() => showQueue('next', 'COD-1', false));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    });
    expect(store.state.ui.queueTicket).toBeNull();
    expect(window.location.hash).toBe('#/queue/next');
    act(() => showQueue('next', 'COD-1', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.queueTicket).toBeNull();
    expect(store.state.ui.view).toBe('queue');
    expect(row(container, 'COD-1')).not.toBeNull();
  });

  it('closes only the pane at Escape, and leaves a pane left over on another page alone', () => {
    render(<App />);
    act(() => showQueue('all', 'COD-1', false));
    act(() => showPage('guard', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('guard');
    expect(store.state.ui.queueTicket).toBe('COD-1');
    act(() => showQueue('all', 'COD-1', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTicket).toBeNull();
  });

  it('gives focus back to the row that opened the pane when it closes, from the close button, the back button and Escape', () => {
    const { container } = render(<App />);
    act(() => showPage('queue', false));
    for (const close of [
      () => fireEvent.click(screen.getByRole('button', { name: 'Close pane' })),
      () =>
        fireEvent.click(
          screen.getByRole('button', { name: 'Back to the list' })
        ),
      () => fireEvent.keyDown(document, { key: 'Escape' })
    ]) {
      act(() => {
        fireEvent.click(row(container, 'COD-2'));
      });
      act(() => {
        close();
      });
      expect(store.state.ui.queueTicket).toBeNull();
      expect(document.activeElement).toBe(row(container, 'COD-2'));
    }
  });

  it('falls back to the tab strip when the row is not in the table', () => {
    const { container } = render(<App />);
    act(() => showQueue('all', 'COD-99', false));
    act(() => closePane());
    expect(document.activeElement).toBe(
      container.querySelector('[data-tab="all"]')
    );
  });

  it('moves focus to the pane heading when the pane replaces the table, but not beside it', () => {
    const { container } = render(<App />);
    act(() => showPage('queue', false));
    act(() => {
      fireEvent.click(row(container, 'COD-2'));
    });
    expect(document.activeElement).toBe(document.getElementById('pane-title'));
    act(() => closePane());
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: true,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined
        }) as unknown as MediaQueryList
    );
    act(() => {
      fireEvent.click(row(container, 'COD-2'));
    });
    expect(document.activeElement).not.toBe(
      document.getElementById('pane-title')
    );
  });

  it('reads the note of a pane a start hash opened once the loader exists, and again when settings recreate it', () => {
    window.history.replaceState(null, '', '/#/queue/all/COD-3');
    render(<App />);
    act(() => openStartHash());
    expect(note.loadNote).not.toHaveBeenCalled();
    act(() => start({} as Adapter));
    expect(note.loadNote).toHaveBeenCalledTimes(1);
    expect(note.loadNote).toHaveBeenLastCalledWith('COD-3');
    // Once read, the note is kept
    store.state.agentNotes.set('COD-3', null);
    act(() => start({} as Adapter));
    expect(note.loadNote).toHaveBeenCalledTimes(1);
    store.state.agentNotes.clear();
    act(() => start({} as Adapter));
    expect(note.loadNote).toHaveBeenCalledTimes(2);
    act(() => start(null));
  });

  it('opens a ticket in the pane from a #ticket/ start hash', () => {
    window.history.replaceState(null, '', '/#ticket/COD-3');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.queueTab).toBe('all');
    expect(
      screen.getByRole('complementary', { name: 'Ticket COD-3' })
    ).not.toBeNull();
    expect(window.location.hash).toBe('#/queue/all/COD-3');
  });

  it('opens the pane of a ticket named by a tab hash', () => {
    window.history.replaceState(null, '', '/#/queue/flight/COD-3');
    render(<App />);
    act(() => openStartHash());
    expect(
      screen.getByRole('complementary', { name: 'Ticket COD-3' })
    ).not.toBeNull();
    expect(
      screen
        .getByRole('tab', { name: /In flight/ })
        .getAttribute('aria-selected')
    ).toBe('true');
  });

  it('keeps Needs you highlighted on its tab and Queue on the others', () => {
    const { container } = render(<App />);
    const current = () =>
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view');
    act(() => showQueue('needs', null, false));
    expect(current()).toBe('needs');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Up next/ }), {
      button: 0
    });
    expect(store.state.ui.queueTab).toBe('next');
    expect(store.state.ui.view).toBe('queue');
    expect(current()).toBe('queue');
    expect(window.location.hash).toBe('#/queue/next');
  });

  it('opens the Activity page filtered on the pane’s ticket', () => {
    render(<App />);
    act(() => showQueue('all', 'COD-3', false));
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: /Activity for this ticket/ })
      );
    });
    expect(store.state.ui.openSheet).toBeNull();
    expect(store.state.ui.view).toBe('activity');
    expect(store.state.ui.activityTab).toBe('activity');
    expect(store.state.ui.actFilter).toBe('COD-3');
  });

  it('opens a ticket from the Overview in the pane, on All open', () => {
    const { container } = render(<App />);
    act(() => showPage('overview', false));
    act(() => openTicket('COD-4'));
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTicket).toBe('COD-4');
    expect(container.querySelector('main#queue')).not.toBeNull();
  });
});

describe('App Sites page', () => {
  const withTenants = () => {
    store.state.data.tenants = payload([tenant('acme'), shared()]);
  };

  it('opens a site pane from a deep link, with the breadcrumb Sites / Tab / key', () => {
    withTenants();
    window.history.replaceState(null, '', '/#/sites/sites/acme');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(store.state.ui).toMatchObject({
      view: 'sites',
      sitesTab: 'sites',
      sitesKey: 'acme'
    });
    expect(
      screen.getByRole('complementary', { name: 'Site ACME' })
    ).toBeTruthy();
    const crumbs = container.querySelector('nav[aria-label="breadcrumb"]');
    expect(crumbs?.textContent).toBe('SitesSitesacme');
  });

  it('selects a row, writes the hash, and Escape closes the pane and returns focus to the row', () => {
    withTenants();
    const { container } = render(<App />);
    act(() => showSites('sites', null, false));
    act(() => {
      fireEvent.click(
        container.querySelector('tr[data-site="acme"]') as HTMLElement
      );
    });
    expect(window.location.hash).toBe('#/sites/sites/acme');
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.sitesKey).toBeNull();
    expect(window.location.hash).toBe('#/sites');
    expect(document.activeElement?.id).toBe('sites-row-acme');
  });

  it('keeps the tab of the page when it is opened again from the sidebar', () => {
    withTenants();
    render(<App />);
    act(() => showSites('deploys', null, false));
    act(() => showPage('overview', false));
    act(() => showPage('sites', false));
    expect(store.state.ui.sitesTab).toBe('deploys');
    expect(window.location.hash).toBe('#/sites/deploys');
  });

  it('closes the pane from its button', () => {
    withTenants();
    render(<App />);
    act(() => showSites('sites', 'acme', false));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    });
    expect(store.state.ui.sitesKey).toBeNull();
  });
});
