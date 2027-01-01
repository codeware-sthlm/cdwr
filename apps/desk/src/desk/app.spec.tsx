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
  captureNote,
  clickSettings,
  closePane,
  deviceChanged,
  frame,
  openSettings,
  openStartHash,
  openTicket,
  selectNotReadyCard,
  selectSite,
  setSettingsOpener,
  showAgent,
  showPage,
  showQueue,
  showSites,
  start,
  store
} from './actions';
import { App } from './app';
import { stubDom } from './components/dom-stubs';
import { PANE_TITLE } from './constants';
import { createState } from './state';
import {
  down,
  filled,
  sentryIssue,
  sentryReport,
  ticketDesk
} from './view/fixtures';

const note = vi.hoisted(() => ({ loadNote: vi.fn(), refresh: vi.fn() }));

// The loader's reads are not this file's to make; its calls are
vi.mock('./load', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./load')>()),
  createLoader: () => ({
    watchAll: vi.fn(),
    refresh: note.refresh,
    stop: vi.fn(),
    loadNote: note.loadNote
  })
}));

beforeEach(() => {
  note.loadNote.mockClear();
  note.refresh.mockClear();
  // jsdom has no matchMedia, ResizeObserver or scrollIntoView: the sheet, the sidebar and the search read them
  stubDom();
  // A test that loads the filled desk leaves it behind
  if (store.state.data.runs) Object.assign(store.state, createState());
  store.state.ui.view = 'overview';
  store.state.ui.queueTab = 'all';
  store.state.ui.queueTicket = null;
  store.state.ui.ticketsTicket = null;
  store.state.ui.notReadyTicket = null;
  store.state.ui.sitesTab = 'sites';
  store.state.ui.sitesKey = null;
  store.state.ui.agentTab = 'session';
  store.state.ui.agentId = null;
  store.state.data.tenants = null;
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
    expect(container.querySelector('#refresh')).toBeNull();
    expect(container.querySelector('#settings')).not.toBeNull();
  });

  it('draws the shell: the sidebar with the brand, the breadcrumb and the header tools', () => {
    const { container } = render(<App />);
    // The sidebar's and the phone header's
    expect(screen.getAllByText('CDWR Desk')).toHaveLength(2);
    expect(
      container.querySelector('header [data-slot="breadcrumb-page"]')
        ?.textContent
    ).toBe('Overview');
    expect(container.querySelector('#search')).not.toBeNull();
    expect(container.querySelector('#settings svg')).not.toBeNull();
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
    ).toEqual(['sites', 'deploys', 'database', 'sentry', 'agent']);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-widget="sites"] a') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('sites');
    expect(window.location.hash).toBe('#/sites');
    expect(container.querySelector('main#sites')).not.toBeNull();
  });

  it('opens the Activity page from its sidebar row', () => {
    const { container } = render(<App />);
    const row = container.querySelector(
      '[data-view="activity"]'
    ) as HTMLElement;
    act(() => {
      fireEvent.click(row);
    });
    expect(store.state.ui.view).toBe('activity');
    expect(window.location.hash).toBe('#/activity');
    expect(container.querySelector('main#activity')).not.toBeNull();
  });

  it.each([
    ['activity', '#/activity'],
    ['notices', '#/activity/notices']
  ] as const)(
    'opens the #%s hash as a tab of the Activity page',
    (id, hash) => {
      window.history.replaceState(null, '', '/#' + id);
      render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('activity');
      expect(store.state.ui.activityTab).toBe(id);
      expect(window.location.hash).toBe(hash);
    }
  );

  it.each([
    ['#/sentry/COD-9', 'sentry', 'sentryTicket', 'COD-9'],
    ['#/cinema/COD-50', 'cinema', 'cinemaTicket', 'COD-50'],
    ['#/cinema', 'cinema', 'cinemaTicket', null],
    ['#/queue/ideas/cod-50', 'cinema', 'cinemaTicket', 'COD-50'],
    ['#/queue/ideas', 'cinema', 'cinemaTicket', null],
    ['#ideas', 'cinema', 'cinemaTicket', null],
    ['#/refinement/COD-9', 'refinement', 'refineTicket', 'COD-9'],
    ['#/refinement', 'refinement', 'refineTicket', null],
    ['#/guard/cms', 'guard', 'guardArea', 'cms'],
    ['#guard', 'guard', 'guardArea', null],
    ['#/activity/notices/COD-4', 'activity', 'activityTicket', 'COD-4'],
    ['#notices', 'activity', 'activityTicket', null],
    ['#/activity/night', 'activity', 'activityTab', 'night']
  ] as const)('opens %s on its page and pane', (hash, view, field, value) => {
    window.history.replaceState(null, '', '/' + hash);
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe(view);
    expect(store.state.ui[field]).toBe(value);
  });

  it('writes the Cinema hash over an older Suggestions tab hash', () => {
    window.history.replaceState(null, '', '/#/queue/ideas/cod-50');
    render(<App />);
    act(() => openStartHash());
    expect(window.location.hash).toBe('#/cinema/COD-50');
  });

  it('calls the settings opener from the Settings button', () => {
    const opener = vi.fn();
    setSettingsOpener(opener);
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('#settings') as HTMLElement);
    expect(opener).toHaveBeenCalledTimes(1);
  });

  describe('Settings on a touch device', () => {
    const OPTIONS = {
      current: null,
      verify: async () => [],
      onSaved: async () => undefined
    };

    beforeEach(() => {
      // A tablet: wider than the phone breakpoint, but a soft keyboard
      stubDom(false, { touch: true });
      setSettingsOpener(() => openSettings(OPTIONS));
    });

    // An open form blocks the other actions of the files that follow
    afterEach(() => {
      cleanup();
      frame.settings = null;
      frame.settingsShown = false;
      frame.settingsByUser = false;
    });

    it('focuses Close when the user opened it, and no field', async () => {
      const { container } = render(<App />);
      fireEvent.click(container.querySelector('#settings') as HTMLElement);
      await waitFor(() =>
        expect(document.activeElement?.id).toBe('sheet-close')
      );
    });

    it('focuses nothing when the boot opened it', async () => {
      render(<App />);
      act(() => openSettings(OPTIONS));
      await screen.findByRole('dialog');
      expect(document.activeElement?.id).not.toBe('sheet-close');
      expect(document.activeElement?.id).not.toBe('settings-linearKey');
    });

    it('opens on Connection after the Notifications tab was asked for', () => {
      setSettingsOpener(() => undefined);
      frame.settingsTab = 'notifications';
      clickSettings();
      expect(frame.settingsTab).toBe('connection');
    });

    it('does not count a tap before boot sets the opener as user-opened', async () => {
      setSettingsOpener(null);
      clickSettings();
      expect(frame.settingsByUser).toBe(false);
      render(<App />);
      act(() => openSettings(OPTIONS));
      await screen.findByRole('dialog');
      expect(document.activeElement?.id).not.toBe('sheet-close');
    });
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

  it('opens the page named by #/<page>', () => {
    const cases = [
      ['#/queue', 'queue', 'main#queue'],
      ['#/cinema', 'cinema', 'main#cinema'],
      ['#/tickets', 'tickets', 'main#tickets'],
      ['#/database', 'database', 'main#database'],
      ['#/guard', 'guard', 'main#guard'],
      ['#/activity', 'activity', 'main#activity'],
      ['#/sentry', 'sentry', 'main#sentry'],
      ['#/agent', 'agent', 'main#agent']
    ] as const;
    for (const [hash, view, selector] of cases) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe(view);
      expect(container.querySelector(selector)).not.toBeNull();
      act(() => showPage('overview', false));
      cleanup();
    }
  });

  it.each([
    ['#/queue', 'queue', 'all', null, '#/queue'],
    ['#/queue/table', 'queue', 'table', null, '#/queue/table'],
    ['#/queue/next', 'queue', 'table', null, '#/queue/table'],
    ['#/queue/board', 'queue', 'board', null, '#/queue/board'],
    ['#/queue/board/COD-3', 'queue', 'board', 'COD-3', '#/queue/board/COD-3'],
    ['#/queue/loops', 'queue', 'loops', null, '#/queue/loops'],
    ['#/queue/handoffs', 'queue', 'loops', null, '#/queue/loops'],
    ['#handoffs', 'queue', 'loops', null, '#/queue/loops'],
    [
      '#/queue/handoffs/COD-3',
      'queue',
      'loops',
      'COD-3',
      '#/queue/loops/COD-3'
    ],
    ['#/queue/prs/COD-3', 'queue', 'prs', 'COD-3', '#/queue/prs/COD-3'],
    ['#/queue/flight/COD-3', 'queue', 'prs', 'COD-3', '#/queue/prs/COD-3'],
    ['#/queue/needs/COD-3', 'queue', 'loops', 'COD-3', '#/queue/loops/COD-3'],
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
      expect(window.location.hash).toBe(written);
      expect(container.querySelector('main#queue')).not.toBeNull();
    }
  );

  it.each(['#/needs', '#/queue/needs'])(
    'opens the Overview for the older Needs you link %s',
    (hash) => {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('overview');
      expect(container.querySelector('main#overview')).not.toBeNull();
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
    window.history.replaceState(null, '', '/#health');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('agent');
    expect(store.state.ui.agentTab).toBe('hosts');
  });

  it('keeps Agent and Sites for the next visit, but not Tickets', () => {
    render(<App />);
    act(() => showPage('sites', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => showPage('tickets', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => showPage('agent', false));
    expect(localStorage.getItem('aq-view')).toBe('agent');
  });

  it.each([
    ['#tree', '#/tickets', null],
    ['#/queue/tree', '#/tickets', null],
    ['#/queue/tree/COD-5', '#/tickets/COD-5', 'COD-5'],
    ['#/tickets/COD-5', '#/tickets/COD-5', 'COD-5']
  ] as const)(
    'opens %s on the Tickets page, and writes %s',
    (hash, written, ticket) => {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('tickets');
      expect(store.state.ui.ticketsTicket).toBe(ticket);
      expect(window.location.hash).toBe(written);
      expect(container.querySelector('main#tickets')).not.toBeNull();
      expect(container.querySelector('main#queue')).toBeNull();
      expect(container.querySelector('main#overview')).toBeNull();
    }
  );

  it('stays on Tickets and on the Guard at Escape', () => {
    render(<App />);
    for (const [view, shown] of [
      ['tickets', 'tickets'],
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
    act(() => showPage('tickets'));
    expect(document.activeElement?.id).toBe('tickets-title');
    act(() => showPage('overview'));
    expect(document.activeElement?.id).toBe('overview-title');
    act(() => showPage('sentry'));
    expect(document.activeElement?.id).toBe('sentry-title');
    act(() => showPage('agent'));
    expect(document.activeElement?.id).toBe('agent-title');
  });

  it('opens the Queue page from the Queue row, with no Tree tab', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-view="queue"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('queue');
    expect(window.location.hash).toBe('#/queue');
    expect(container.querySelector('main#queue')).not.toBeNull();
    expect(screen.queryByRole('tab', { name: 'Tree' })).toBeNull();
  });

  it('opens the ticket tree from the Tickets row', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-view="tickets"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('tickets');
    expect(window.location.hash).toBe('#/tickets');
    expect(container.querySelector('main#tickets')).not.toBeNull();
    expect(container.querySelector('main#queue')).toBeNull();
  });

  it('opens a tree row in the pane on the Tickets page, writes the hash, and closes it at Escape', () => {
    Object.assign(store.state, createState(), ticketDesk());
    store.state.ui.view = 'overview';
    const { container } = render(<App />);
    act(() => showPage('tickets', false));
    act(() => {
      fireEvent.click(
        container.querySelector('#tree-row-COD-3') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('tickets');
    expect(store.state.ui.ticketsTicket).toBe('COD-3');
    expect(window.location.hash).toBe('#/tickets/COD-3');
    expect(container.querySelector(`#${PANE_TITLE}`)).not.toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('tickets');
    expect(store.state.ui.ticketsTicket).toBeNull();
    expect(window.location.hash).toBe('#/tickets');
    expect(container.querySelector(`#${PANE_TITLE}`)).toBeNull();
    expect(document.activeElement?.id).toBe('tree-row-COD-3');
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

  it('keeps the Agent row current on the Hosts tab, and Tickets on its page', () => {
    const { container } = render(<App />);
    const current = () =>
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view');
    act(() => showAgent('hosts', null, false));
    expect(current()).toBe('agent');
    act(() => showPage('tickets', false));
    expect(current()).toBe('tickets');
  });

  it.each([
    ['before', 'overview', 'main#overview', ''],
    ['limit', 'queue', 'main#queue', '#/queue/prs'],
    ['session', 'agent', 'main#agent', '#/agent'],
    ['effort', 'agent', 'main#agent', '#/agent/effort'],
    ['notices', 'activity', 'main#activity', '#/activity/notices'],
    ['health', 'agent', 'main#agent', '#/agent/hosts'],
    ['platform', 'sites', 'main#sites', '#/sites']
  ] as const)(
    'opens the old #%s sheet link on the %s page, and writes %s',
    (id, view, selector, written) => {
      window.history.replaceState(null, '', '/#' + id);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe(view);
      expect(container.querySelector(selector)).not.toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(window.location.hash).toBe(written);
    }
  );

  it('writes the pane of a ticket into the hash, on the tab on show', () => {
    render(<App />);
    act(() => openTicket('COD-5'));
    expect(window.location.hash).toBe('#/queue/all/COD-5');
    act(() => showPage('queue', false, { tab: 'table', ticket: null }));
    act(() => openTicket('COD-6'));
    expect(window.location.hash).toBe('#/queue/table/COD-6');
    act(() => showPage('overview', false));
    expect(window.location.hash).toBe('');
  });

  it('keeps the tree view on Escape in the search dialog', () => {
    const { container } = render(<App />);
    act(() => showPage('tickets', false));
    fireEvent.click(container.querySelector('#search') as HTMLElement);
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'COD-1' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelector('main#tickets')).not.toBeNull();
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
    expect(container.querySelectorAll('main#agent [data-tab]')).toHaveLength(9);
  });
});

describe('App pages per device', () => {
  const open = (hash: string) => {
    window.history.replaceState(null, '', '/' + hash);
    const utils = render(<App />);
    act(() => openStartHash());
    return utils;
  };

  it('lands on the Overview on a phone with no start hash, drawn compactly', () => {
    stubDom(true);
    const { container } = open('');
    expect(store.state.ui.view).toBe('overview');
    expect(container.querySelector('main#overview')).not.toBeNull();
    expect(
      container.querySelector('main#overview [data-testid="phone-overview"]')
    ).not.toBeNull();
    expect(container.querySelector('[data-widget]')).toBeNull();
  });

  it('lands on the Overview on the desktop with no start hash, drawn in full', () => {
    const { container } = open('');
    expect(store.state.ui.view).toBe('overview');
    expect(container.querySelector('main#overview')).not.toBeNull();
    expect(container.querySelector('[data-widget]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="phone-overview"]')
    ).toBeNull();
  });

  it.each(['#/needs', '#/home', '#/waiting', '#/waiting/COD-6'])(
    'opens the Overview from the removed %s start hash on a phone',
    (hash) => {
      stubDom(true);
      const { container } = open(hash);
      expect(store.state.ui.view).toBe('overview');
      expect(window.location.hash).toBe('');
      expect(
        container.querySelector('[data-testid="phone-overview"]')
      ).not.toBeNull();
    }
  );

  it.each(['#/home?item=COD-12', '#/waiting?item=COD-12'])(
    'opens the ticket a push names, %s, on Tickets on a phone',
    (hash) => {
      stubDom(true);
      open(hash);
      expect(store.state.ui.view).toBe('tickets');
      expect(store.state.ui.ticketsTicket).toBe('COD-12');
    }
  );

  it('ends the In progress highlight on leaving the page, so a later visit does not replay it', () => {
    stubDom(true);
    open('#/progress?item=COD-12');
    expect(frame.progressItem?.id).toBe('COD-12');
    act(() => showPage('overview', false));
    expect(frame.progressItem).toBeNull();
    act(() => showPage('progress', false));
    expect(frame.progressItem).toBeNull();
  });

  it.each([
    ['#/decide/COD-5', 'COD-5'],
    ['#/decide/cod-5', 'COD-5'],
    ['#/not-ready/COD-5', 'COD-5'],
    ['#/not-ready/cod-5', 'COD-5']
  ])('opens Decide on the card %s names on a phone', (hash, ticket) => {
    stubDom(true);
    const { container } = open(hash);
    expect(store.state.ui.view).toBe('decide');
    expect(store.state.ui.notReadyTicket).toBe(ticket);
    expect(window.location.hash).toBe(`#/decide/${ticket}`);
    expect(container.querySelector('main#decide')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="decide-page"]')
    ).not.toBeNull();
    // the deck, the phone's only Decide row, is the page itself: no chip points at it
    expect(container.querySelector('[data-testid="decide-chips"]')).toBeNull();
  });

  it.each(['#/decide', '#/not-ready'])(
    'opens the bare Decide page from %s on a phone',
    (hash) => {
      stubDom(true);
      open(hash);
      expect(store.state.ui.view).toBe('decide');
      expect(store.state.ui.notReadyTicket).toBeNull();
      expect(window.location.hash).toBe('#/decide');
    }
  );

  it.each(['#/decide/COD-5', '#/not-ready/COD-5'])(
    'opens the Queue Not ready tab from %s on the desktop',
    (hash) => {
      open(hash);
      expect(store.state.ui.view).toBe('queue');
      expect(store.state.ui.queueTab).toBe('not-ready');
      expect(store.state.ui.queueTicket).toBe('COD-5');
    }
  );

  it('keeps the card on show when the page is visited again without a ticket', () => {
    stubDom(true);
    open('#/decide/COD-5');
    act(() => showPage('overview', false));
    act(() => showPage('decide', 'keep'));
    expect(store.state.ui.notReadyTicket).toBe('COD-5');
    expect(window.location.hash).toBe('#/decide/COD-5');
  });

  it('writes the card on show, or none for an emptied deck, into the hash', () => {
    stubDom(true);
    open('#/decide/COD-5');
    act(() => selectNotReadyCard('COD-6'));
    expect(store.state.ui.notReadyTicket).toBe('COD-6');
    expect(window.location.hash).toBe('#/decide/COD-6');
    act(() => selectNotReadyCard(null));
    expect(store.state.ui.notReadyTicket).toBeNull();
    expect(window.location.hash).toBe('#/decide');
  });

  it('leaves another page alone when a late card write arrives', () => {
    stubDom(true);
    open('#/decide/COD-5');
    act(() => showPage('overview', false));
    act(() => selectNotReadyCard('COD-6'));
    expect(store.state.ui.notReadyTicket).toBe('COD-5');
  });

  it.each(['#/decide/x', '#/decide/COD-5/more'])(
    'lands on the Overview for the junk hash %s on a phone',
    (hash) => {
      stubDom(true);
      open(hash);
      expect(store.state.ui.view).toBe('overview');
    }
  );

  it('follows a hash change to another card on the Decide page', () => {
    stubDom(true);
    open('#/decide/COD-5');
    window.history.replaceState(null, '', '/#/decide/COD-6');
    act(() => openStartHash());
    expect(store.state.ui.notReadyTicket).toBe('COD-6');
    expect(window.location.hash).toBe('#/decide/COD-6');
  });

  it('opens the Overview from a #/waiting start hash on the desktop', () => {
    open('#/waiting');
    expect(store.state.ui.view).toBe('overview');
  });

  it('reaches the Dismiss pile from the Decide page', () => {
    stubDom(true);
    open('#/decide');
    fireEvent.click(screen.getByTestId('decide-pile'));
    expect(store.state.ui.view).toBe('pile');
  });

  it('opens a ticket from a Queue hash in the Tickets pane on a phone', () => {
    stubDom(true);
    open('#/queue/prs/COD-12');
    expect(store.state.ui.view).toBe('tickets');
    expect(store.state.ui.ticketsTicket).toBe('COD-12');
    expect(window.location.hash).toBe('#/tickets/COD-12');
  });

  it('lands on the Overview when a phone is asked for a desktop page', () => {
    stubDom(true);
    render(<App />);
    act(() => showPage('agent', false));
    expect(store.state.ui.view).toBe('overview');
  });

  it('lands on the Queue Not ready tab when the desktop is asked for Decide', () => {
    render(<App />);
    act(() => showPage('decide', false));
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTab).toBe('not-ready');
  });

  it('redraws the Overview in its other layout when the window crosses the phone width', () => {
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(container.querySelector('[data-widget]')).not.toBeNull();
    stubDom(true);
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('overview');
    expect(
      container.querySelector('[data-testid="phone-overview"]')
    ).not.toBeNull();
    stubDom();
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('overview');
    expect(container.querySelector('[data-widget]')).not.toBeNull();
  });

  it('moves Decide to the Queue Not ready tab when the window widens, and back', () => {
    stubDom(true);
    render(<App />);
    act(() => showPage('decide', false));
    store.state.ui.notReadyTicket = 'COD-5';
    stubDom();
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('queue');
    expect(store.state.ui.queueTab).toBe('not-ready');
  });

  it('keeps a page both devices show when the window crosses the phone width', () => {
    render(<App />);
    act(() => showPage('chat', false));
    stubDom(true);
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('chat');
  });

  it('moves Sites to Platform when the window narrows, and back', () => {
    render(<App />);
    act(() => showPage('sites', false));
    stubDom(true);
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('platform');
    stubDom();
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('sites');
  });

  it('opens the Overview, not the remembered Sites, for a removed phone page on the desktop', () => {
    localStorage.setItem('aq-view', 'sites');
    open('#/home');
    expect(store.state.ui.view).toBe('overview');
  });

  it('keeps a ticket pane through Tickets when the window narrows, whatever the URL says', () => {
    render(<App />);
    act(() => showQueue('prs', 'COD-5', false));
    window.history.replaceState(null, '', '/#/agent');
    stubDom(true);
    act(() => deviceChanged());
    expect(store.state.ui.view).toBe('tickets');
    expect(store.state.ui.ticketsTicket).toBe('COD-5');
  });
});

describe('App quick capture', () => {
  beforeEach(() => {
    stubDom(true);
    store.state.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  });

  afterEach(() => {
    store.state.controls.target = null;
    frame.chatPrefill = null;
  });

  it('has a Capture button on a phone page, which opens a new thread with the draft text in a focused box and sends nothing', async () => {
    window.history.replaceState(null, '', '/');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('overview');
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
    expect(store.state.ui.view).toBe('chat');
    expect(store.state.chat.selected).toBeNull();
    expect(store.state.chat.pending).toBeNull();
    // The focus lands in the tap, with no frame to wait for
    const box =
      screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…');
    expect(box.value).toBe('Draft a ticket: ');
    expect(document.activeElement).toBe(box);
    // The box took the prefill, so a remount does not apply it again
    expect(frame.chatPrefill).toBeNull();
  });

  it('keeps text already in the new thread box and only focuses it', () => {
    window.history.replaceState(null, '', '/');
    render(<App />);
    act(() => openStartHash());
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
    const box =
      screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…');
    fireEvent.change(box, { target: { value: 'Fix the search' } });
    box.blur();
    act(() => captureNote());
    expect(box.value).toBe('Fix the search');
    expect(document.activeElement).toBe(box);
  });
});

describe('App, Tickets on a phone', () => {
  const tickets = (phone: boolean) => {
    stubDom(phone);
    Object.assign(store.state, createState(), ticketDesk());
    store.state.ui.view = 'overview';
    const utils = render(<App />);
    act(() => showPage('tickets', false));
    return utils;
  };

  it('draws the phone list in place of the tree', () => {
    const { container } = tickets(true);
    expect(container.querySelector('main#tickets [data-rows]')).not.toBeNull();
    expect(container.querySelector('#tree-row-COD-3')).not.toBeNull();
    expect(container.querySelector('[data-badges]')).toBeNull();
    expect(container.querySelector('[data-filter="finished"]')).toBeNull();
  });

  it('still draws the tree at desktop width', () => {
    const { container } = tickets(false);
    expect(container.querySelector('[data-rows]')).toBeNull();
    expect(container.querySelector('[data-badges]')).not.toBeNull();
    expect(container.querySelector('[data-filter="finished"]')).not.toBeNull();
  });

  it('opens the ticket full page from a tap on its row, and goes back to the list', () => {
    const { container } = tickets(true);
    act(() => {
      fireEvent.click(
        container.querySelector('#tree-row-COD-3') as HTMLElement
      );
    });
    expect(store.state.ui.ticketsTicket).toBe('COD-3');
    expect(window.location.hash).toBe('#/tickets/COD-3');
    expect(container.querySelector(`#${PANE_TITLE}`)).not.toBeNull();
    expect(container.querySelector('[data-rows]')).toBeNull();
    const back = container.querySelector('[data-pane="back"]');
    expect(back?.textContent).toBe('Back to the list');
    act(() => {
      fireEvent.click(back as HTMLElement);
    });
    expect(store.state.ui.ticketsTicket).toBeNull();
    expect(window.location.hash).toBe('#/tickets');
    expect(container.querySelector(`#${PANE_TITLE}`)).toBeNull();
    expect(container.querySelector('[data-rows]')).not.toBeNull();
    expect(document.activeElement?.id).toBe('tree-row-COD-3');
  });

  it('opens a ticket straight from #/tickets/COD-n', () => {
    stubDom(true);
    Object.assign(store.state, createState(), ticketDesk());
    window.history.replaceState(null, '', '/#/tickets/COD-3');
    const { container } = render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('tickets');
    expect(store.state.ui.ticketsTicket).toBe('COD-3');
    expect(container.querySelector(`#${PANE_TITLE}`)).not.toBeNull();
    expect(container.querySelector('[data-rows]')).toBeNull();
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
    const row = section?.querySelector('[data-column="bug"] #sentry-row-COD-9');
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
    expect(
      container.querySelector('main#sentry [id^="sentry-row-"]')
    ).toBeNull();
    expect(screen.getByText('No Sentry tickets')).not.toBeNull();
  });

  it('keeps the Open loops count as it is with a sentry ticket', () => {
    const count = (withSentry: boolean): string | null | undefined => {
      load(withSentry);
      store.state.ui.view = 'overview';
      const { container, unmount } = render(<App />);
      const n = container.querySelector(
        '[aria-label="Open loops"] [data-slot="badge"]'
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
    act(() => showQueue('table', 'COD-1', false));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    });
    expect(store.state.ui.queueTicket).toBeNull();
    expect(window.location.hash).toBe('#/queue/table');
    act(() => showQueue('table', 'COD-1', false));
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

  it('offers Try again on a failure a read again can clear, and refreshes on it', () => {
    const { container } = render(<App />);
    act(() => start({} as Adapter));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    act(() => {
      store.state.errors.set('list:started', {
        code: 'rate_limited',
        message: ''
      });
      store.notify();
    });
    expect(container.querySelector('#notice')?.textContent).toContain(
      'Linear is rate-limiting the desk. Showing the last data; it retries shortly.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(note.refresh).toHaveBeenCalledTimes(1);
    expect(frame.refreshing).toBe(true);
    act(() => {
      store.state.errors.clear();
      start(null);
    });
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
    window.history.replaceState(null, '', '/#/queue/prs/COD-3');
    render(<App />);
    act(() => openStartHash());
    expect(
      screen.getByRole('complementary', { name: 'Ticket COD-3' })
    ).not.toBeNull();
    expect(
      screen
        .getByRole('tab', { name: /Open PRs/ })
        .getAttribute('aria-selected')
    ).toBe('true');
  });

  it('keeps Queue highlighted on every tab, the Loops tab included', () => {
    const { container } = render(<App />);
    const current = () =>
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view');
    act(() => showQueue('loops', null, false));
    expect(current()).toBe('queue');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /On the table/ }), {
      button: 0
    });
    expect(store.state.ui.queueTab).toBe('table');
    expect(store.state.ui.view).toBe('queue');
    expect(current()).toBe('queue');
    expect(window.location.hash).toBe('#/queue/table');
  });

  it('opens the Activity page filtered on the pane’s ticket', () => {
    render(<App />);
    act(() => showQueue('all', 'COD-3', false));
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: /Activity for this ticket/ })
      );
    });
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
