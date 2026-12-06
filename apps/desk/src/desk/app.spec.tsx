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

import {
  hideSheet,
  openStartHash,
  openTicket,
  setSettingsOpener,
  sheetActions,
  showPage,
  showSheet,
  store
} from './actions';
import { App } from './app';
import { stubDom } from './components/dom-stubs';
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

beforeEach(() => {
  // jsdom has no matchMedia, ResizeObserver or scrollIntoView: the sheet, the sidebar and the search read them
  stubDom();
  store.state.ui.view = 'overview';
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
    expect(container.querySelector('main#platform')).not.toBeNull();
  });

  it('opens the Needs you page on its sidebar row, with the Waiting sheet over the Overview', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-view="needs"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('needs');
    expect(store.state.ui.openSheet).toBe('before');
    expect(container.querySelector('main#overview')).not.toBeNull();
  });

  it.each([
    ['needs', 'before'],
    ['activity', 'activity']
  ] as const)(
    'goes back to the Overview when the %s sheet closes, and focuses the row that opened it',
    async (page, sheet) => {
      const { container } = render(<App />);
      const row = container.querySelector(
        `[data-view="${page}"]`
      ) as HTMLElement;
      act(() => row.focus());
      act(() => {
        fireEvent.click(row);
      });
      expect(store.state.ui.view).toBe(page);
      expect(store.state.ui.openSheet).toBe(sheet);
      act(() => hideSheet());
      expect(store.state.ui.view).toBe('overview');
      expect(store.state.ui.openSheet).toBeNull();
      expect(window.location.hash).toBe('');
      expect(
        container
          .querySelector('[data-view][aria-current="page"]')
          ?.getAttribute('data-view')
      ).toBe('overview');
      expect(
        container.querySelector('header [data-slot="breadcrumb-page"]')
          ?.textContent
      ).toBe('Overview');
      await waitFor(() => expect(document.activeElement).toBe(row));
    }
  );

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

  it('opens the Platform view named by the start hash, and from an old #tenants link', () => {
    for (const hash of ['#/sites', '#platform', '#tenants']) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      expect(container.querySelector('main#overview')).not.toBeNull();
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('sites');
      expect(container.querySelector('main#platform')).not.toBeNull();
      expect(container.querySelector('main#overview')).toBeNull();
      cleanup();
      act(() => showPage('overview', false));
    }
  });

  it('opens Agent health from #health and from an old #nuc link', () => {
    for (const hash of ['#health', '#nuc']) {
      window.history.replaceState(null, '', '/' + hash);
      const { container } = render(<App />);
      act(() => openStartHash());
      expect(store.state.ui.view).toBe('health');
      expect(container.querySelector('main#health')).not.toBeNull();
      expect(container.querySelector('#cards')).toBeNull();
      cleanup();
      act(() => showPage('agent', false));
    }
  });

  it('opens the Platform view kept for this device when the start hash names none', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    expect(localStorage.getItem('aq-view')).toBe('sites');
    act(() => {
      store.state.ui.view = 'overview';
    });
    window.history.replaceState(null, '', '/');
    act(() => openStartHash());
    expect(store.state.ui.view).toBe('sites');
    expect(container.querySelector('main#platform')).not.toBeNull();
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
      ['#/queue', 'queue', null, 'main#tree'],
      ['#/database', 'database', null, 'main#platform'],
      ['#/guard', 'guard', null, 'main#guard'],
      ['#/needs', 'needs', 'before', 'main#overview'],
      ['#/activity', 'activity', 'activity', 'main#overview'],
      ['#/sentry', 'sentry', null, 'main#sentry'],
      ['#/agent', 'agent', null, '#cards']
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
    expect(store.state.ui.view).toBe('health');
  });

  it('keeps Agent and Platform for the next visit, but not Agent health or the tree', () => {
    render(<App />);
    act(() => showPage('sites', false));
    act(() => showPage('health', false));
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
    expect(container.querySelector('main#tree')).not.toBeNull();
    expect(container.querySelector('main#overview')).toBeNull();
    expect(store.state.ui.openSheet).toBeNull();
  });

  it('stays on the tree and on the Guard at Escape, and the tree back button goes to the Overview', () => {
    const { container } = render(<App />);
    for (const view of ['tree', 'guard'] as const) {
      act(() => showPage(view, false));
      act(() => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(store.state.ui.view).toBe(view);
    }
    act(() => showPage('tree', false));
    act(() => {
      fireEvent.click(
        container.querySelector('button[data-back="overview"]') as HTMLElement
      );
    });
    expect(store.state.ui.view).toBe('overview');
    expect(container.querySelector('main#overview')).not.toBeNull();
    expect(container.querySelector('main#tree')).toBeNull();
  });

  it('focuses the title of the page it goes to, desk pages too', () => {
    render(<App />);
    act(() => showPage('tree'));
    expect(document.activeElement?.id).toBe('tree-title');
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
    expect(container.querySelector('main#tree')).not.toBeNull();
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
    expect(container.querySelector('main#platform')).not.toBeNull();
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
    expect(container.querySelector('#cards')).not.toBeNull();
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

  it('keeps the Agent row current on Agent health, and Queue on the tree', () => {
    const { container } = render(<App />);
    const current = () =>
      container
        .querySelector('[data-view][aria-current="page"]')
        ?.getAttribute('data-view');
    act(() => showPage('health', false));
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

  it('opens the Ticket sheet named by a #ticket/ start hash, titled with the id', () => {
    window.history.replaceState(null, '', '/#ticket/COD-1');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.openSheet).toBe('ticket');
    expect(store.state.ui.ticket).toBe('COD-1');
    expect(screen.getByRole('dialog', { name: 'COD-1' })).not.toBeNull();
    expect(window.location.hash).toBe('#ticket/COD-1');
  });

  it('takes a lower-case or bare number in a #ticket/ hash, and opens nothing for a bare #ticket', () => {
    window.history.replaceState(null, '', '/#ticket/cod-12');
    render(<App />);
    act(() => openStartHash());
    expect(store.state.ui.ticket).toBe('COD-12');
    act(() => hideSheet());
    store.state.ui.ticket = null;
    window.history.replaceState(null, '', '/#ticket');
    act(() => openStartHash());
    expect(store.state.ui.openSheet).toBeNull();
  });

  it('writes #ticket/COD-n when a ticket is opened', () => {
    render(<App />);
    act(() => openTicket('COD-5'));
    expect(window.location.hash).toBe('#ticket/COD-5');
    act(() => hideSheet());
    expect(window.location.hash).toBe('');
  });

  it('gives focus back to what opened the Ticket sheet, else to the search field', async () => {
    const { container } = render(<App />);
    const refresh = container.querySelector('#refresh') as HTMLElement;
    act(() => refresh.focus());
    act(() => openTicket('COD-5'));
    act(() => hideSheet());
    await waitFor(() => expect(document.activeElement).toBe(refresh));
    // One opened without focus, as a start hash does, has no opener
    act(() => openTicket('COD-6', false));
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
    expect(container.querySelector('main#tree')).not.toBeNull();
  });

  it('returns to Agent on Escape from Agent health', () => {
    const { container } = render(<App />);
    act(() => showPage('health', false));
    expect(container.querySelector('#cards')).toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(container.querySelector('#cards')).not.toBeNull();
    expect(container.querySelector('main#health')).toBeNull();
  });

  it('stays on Platform and on Agent at Escape', () => {
    const { container } = render(<App />);
    act(() => showPage('sites', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('sites');
    expect(container.querySelector('main#platform')).not.toBeNull();
    act(() => showPage('agent', false));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(store.state.ui.view).toBe('agent');
  });

  it('focuses the Agent health title when the view opens', () => {
    render(<App />);
    act(() => showPage('health'));
    expect(document.activeElement?.id).toBe('health-title');
  });

  it('focuses the Agent title when Agent health closes', () => {
    render(<App />);
    act(() => showPage('health'));
    act(() => showPage('agent'));
    expect(document.activeElement?.id).toBe('agent-title');
  });

  it('focuses the Sites title when it is reached from a link on the page', () => {
    const { container } = render(<App />);
    act(() => {
      fireEvent.click(
        container.querySelector('[data-widget="sites"] a') as HTMLElement
      );
    });
    expect(document.activeElement?.id).toBe('platform-title');
  });

  it('opens the Waiting on you sheet from a click on its card', () => {
    const { container } = render(<App />);
    act(() => showPage('agent', false));
    act(() => {
      fireEvent.click(
        container.querySelector('article[data-w="before"]') as HTMLElement
      );
    });
    expect(store.state.ui.openSheet).toBe('before');
    expect(window.location.hash).toBe('#before');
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
    expect(section?.getAttribute('aria-label')).toBe('Sentry tickets');
    expect(section?.querySelector('h2')?.textContent).toBe('Sentry · 1');
    const li = section?.querySelector('li');
    expect(li?.querySelector('.verdict')?.textContent).toBe('bug');
    expect(li?.querySelector('.short-id')?.textContent).toBe('CMS-2Z');
    expect(li?.querySelector('.tenant')?.textContent).toBe('acme');
    expect(li?.querySelector('.release')?.textContent).toBe('cdwr-cms@1.2.3');
    expect(li?.querySelector('.todo')?.textContent).toBe(
      'Ready it (agent:ready) or cancel it'
    );
    expect(
      Array.from(li?.querySelectorAll('a') ?? []).map((a) => [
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
    expect(container.querySelector('main#sentry li')).toBeNull();
    expect(screen.getByText('No Sentry tickets')).not.toBeNull();
  });

  it('keeps the Waiting on you count as it is with a sentry ticket', () => {
    const count = (withSentry: boolean): string | null | undefined => {
      load(withSentry);
      store.state.ui.view = 'agent';
      const { container, unmount } = render(<App />);
      const n = container.querySelector('.waiting b.count')?.textContent;
      unmount();
      return n;
    };
    expect(count(false)).toBe('5');
    expect(count(true)).toBe('5');
  });

  it('opens no sheet from a click on the card', () => {
    load(true);
    const { container } = render(<App />);
    fireEvent.click(
      container.querySelector('main#sentry article') as HTMLElement
    );
    expect(store.state.ui.openSheet).toBeNull();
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
    expect(store.state.ui.view).toBe('tree');
    expect(container.querySelector('#tree-title')).not.toBeNull();
    expect(store.state.ui.treeOpen['COD-10']).toBe(true);
    expect(
      container.querySelector('button[aria-label="Collapse COD-10 sub-issues"]')
    ).not.toBeNull();
    expect(
      container.querySelector('#tree-COD-10')?.hasAttribute('hidden')
    ).toBe(false);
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
    expect(
      container.querySelector('#tree-COD-10')?.hasAttribute('hidden')
    ).toBe(false);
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
    expect(store.state.ui.view).toBe('tree');
    expect(container.querySelector('#tree-title')).not.toBeNull();
    const row = container.querySelector('#tree-row-COD-1');
    expect(document.activeElement).toBe(row);
    expect(row?.hasAttribute('data-shown')).toBe(true);
  });
});
