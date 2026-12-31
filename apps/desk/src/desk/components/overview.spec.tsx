// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FlowSegmentRow } from '../../supabase';
import type { PlatformApi } from '../../tenants/actions';
import {
  NOW as TENANTS_NOW,
  flyApp,
  payload,
  shared,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { model } from '../model';
import { OverviewSeen } from '../seen';
import { type DeskState } from '../state';
import { NOW, down, filled } from '../view/fixtures';
import { loopsOf } from '../view/loops';
import { inMotion, needsRows } from '../view/overview';
import { OVERVIEW_SEEN_KEY } from '../view/seen';

import { stubDom } from './dom-stubs';
import { Overview, type OverviewActions } from './overview';

beforeEach(() => {
  stubDom();
  // Leaving an Overview keeps a mark
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const platform = (over: Partial<PlatformApi> = {}): PlatformApi => ({
  can: true,
  host: 'nuc',
  commands: new Map(),
  send: vi.fn().mockResolvedValue({ id: 1, status: 'pending', note: '' }),
  ...over
});

const actions = (): OverviewActions => ({
  onPage: vi.fn(),
  onSites: vi.fn(),
  onQueue: vi.fn(),
  onPress: vi.fn(),
  onSeeProblems: vi.fn(),
  onTicket: vi.fn()
});

const mount = (
  s: DeskState = filled(),
  a = actions(),
  p = platform(),
  now = NOW
) => {
  const m = model(s, now);
  const tenants = tenantsView(s.data.tenants, now);
  const utils = render(
    <OverviewSeen>
      {(mark) => (
        <Overview
          m={m}
          state={s}
          now={now}
          platform={p}
          tenants={tenants}
          motions={inMotion(m, s.data.githubEvents, s.data.deployRuns, now)}
          loops={m.runs ? loopsOf(m, s.details, now) : []}
          needs={m.runs ? needsRows(m, s.details, now) : []}
          actions={a}
          mark={mark}
        />
      )}
    </OverviewSeen>
  );
  return { ...utils, a, p };
};

/** Opens the ⋯ menu inside `scope` and returns the item by its name */
const menuItem = (scope: HTMLElement, name: string): HTMLElement => {
  const more = scope.querySelector<HTMLElement>('[data-more]');
  if (!more) throw new Error('no ⋯ button');
  fireEvent.keyDown(more, { key: 'Enter' });
  return screen.getByRole('menuitem', { name });
};

const widgets = (c: HTMLElement) => [
  ...c.querySelectorAll<HTMLElement>('[data-widget]')
];

const card = (c: HTMLElement, label: string): HTMLElement => {
  const found = c.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`no card ${label}`);
  return found;
};

const stage = (c: HTMLElement, name: string): HTMLElement => {
  const found = c.querySelector<HTMLElement>(`[data-stage="${name}"]`);
  if (!found) throw new Error(`no stage ${name}`);
  return found;
};

/** COD-1 has been ready for 30 hours, the limit of a ready ticket being 24 */
const withStaleReady = (): DeskState => {
  const s = filled();
  const segment: FlowSegmentRow = {
    ticket: 'COD-1',
    phase: 'queued',
    started_at: new Date(NOW.getTime() - 30 * 36e5).toISOString(),
    ended_at: null,
    actor: 'agent'
  };
  s.data.flow = { segments: [segment], waits: [], sessions: [] };
  return s;
};

describe('Overview', () => {
  it('draws the five widgets in vital order, unknown while no tenants have arrived', () => {
    const { container } = mount();
    const cards = widgets(container);
    expect(cards.map((c) => c.dataset.widget)).toEqual([
      'sites',
      'deploys',
      'database',
      'sentry',
      'agent'
    ]);
    expect(cards[0].dataset.tone).toBe('unknown');
    expect(within(cards[0]).getByText('No data')).toBeTruthy();
    expect(cards[4].dataset.tone).not.toBe('unknown');
  });

  it("opens each widget's page from its link", () => {
    const { container, a } = mount();
    for (const page of ['sites', 'database', 'sentry', 'agent']) {
      const card = container.querySelector(
        `[data-widget="${page}"]`
      ) as HTMLElement;
      fireEvent.click(card.querySelector('a') as HTMLElement);
      expect(a.onPage).toHaveBeenLastCalledWith(page);
    }
    const deploys = container.querySelector(
      '[data-widget="deploys"]'
    ) as HTMLElement;
    fireEvent.click(deploys.querySelector('a') as HTMLElement);
    expect(a.onSites).toHaveBeenLastCalledWith('deploys');
  });

  it('draws none of what the Agent page took: runs today, shipped, effort, plan usage', () => {
    const { container } = mount();
    for (const sheet of [
      'runs',
      'shipped',
      'effort',
      'plan',
      'limit',
      'scheduler',
      'timers',
      'session',
      'before'
    ])
      expect(container.querySelector(`[data-w="${sheet}"]`), sheet).toBeNull();
    expect(container.querySelector('[data-agent-header]')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
    for (const text of [
      /runs today/i,
      /median duration/i,
      /shipped/i,
      /effort/i,
      /plan usage/i
    ])
      expect(screen.queryByText(text), String(text)).toBeNull();
  });

  it('draws the problems between the widgets and the rest', () => {
    const s = down(filled());
    const { container, a } = mount(s);
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(
      container
        .querySelector('[data-widget="agent"]')
        ?.compareDocumentPosition(alert as Node)
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(screen.getByText('See problems'));
    expect(a.onSeeProblems).toHaveBeenCalledTimes(1);
  });

  it('no longer draws Needs you or the Activity feed', () => {
    const { container } = mount();
    expect(container.querySelector('[aria-label="Needs you"]')).toBeNull();
    expect(container.querySelector('[aria-label="Activity"]')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Needs you' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Activity' })).toBeNull();
  });
});

describe('Overview In flight', () => {
  it('draws a cell per stage, opening where its tickets are', () => {
    const { container, a } = mount();
    const cells = [...container.querySelectorAll<HTMLElement>('[data-stage]')];
    expect(cells.map((c) => c.dataset.stage)).toEqual([
      'ready',
      'planned',
      'working',
      'review',
      'merging',
      'applying',
      'verifying',
      'done-today'
    ]);
    const ready = stage(container, 'ready');
    expect(within(ready).getByText('1')).toBeTruthy();
    expect(within(ready).getByText('COD-1')).toBeTruthy();
    fireEvent.click(ready);
    expect(a.onQueue).toHaveBeenLastCalledWith('table');
    fireEvent.click(stage(container, 'review'));
    expect(a.onQueue).toHaveBeenLastCalledWith('prs');
    fireEvent.click(stage(container, 'done-today'));
    expect(a.onPage).toHaveBeenLastCalledWith('activity');
    fireEvent.click(
      within(card(container, 'In flight')).getByRole('button', {
        name: 'Queue →'
      })
    );
    expect(a.onQueue).toHaveBeenLastCalledWith('table');
  });

  it('shows no count for Done today until the flow has loaded', () => {
    const { container } = mount();
    expect(within(stage(container, 'done-today')).getByText('–')).toBeTruthy();
  });

  it('warns on a stage whose oldest ticket has waited past its limit', () => {
    const { container } = mount(withStaleReady());
    const ready = stage(container, 'ready');
    expect(ready.dataset.warn).toBe('true');
    expect(within(ready).getByText(/^oldest /)).toBeTruthy();
    expect(within(ready).getByText('1').className).toContain('text-warn-text');
    expect(stage(container, 'review').dataset.warn).toBe('false');
  });

  it('says it is loading before the queue arrives, not zeros', () => {
    const s = filled();
    s.data.runs = null;
    const { container } = mount(s);
    const flight = card(container, 'In flight');
    expect(flight.textContent).toContain('Loading…');
    expect(flight.querySelector('[data-stage]')).toBeNull();
  });
});

describe('Overview Open loops', () => {
  it('draws the open loops card', () => {
    const { container } = mount();
    const loops = card(container, 'Open loops');
    expect(
      within(loops).getByRole('heading', { name: 'Open loops' })
    ).toBeTruthy();
    expect(loops.querySelectorAll('[data-loop]').length).toBeGreaterThan(0);
  });

  it('hands a ticket and the page links to the page', () => {
    const { container, a } = mount();
    const loops = card(container, 'Open loops');
    fireEvent.click(within(loops).getByRole('button', { name: 'All loops →' }));
    expect(a.onQueue).toHaveBeenLastCalledWith('loops');
    const row = loops.querySelector('[data-loop]') as HTMLElement;
    fireEvent.click(within(row).getAllByRole('button')[0]);
    expect(a.onTicket).toHaveBeenCalledTimes(1);
  });
});

describe('Overview Decide, Since and Coming up', () => {
  it('draws the three cards in the side column', () => {
    const { container } = mount();
    for (const label of [
      'Decide when you have time',
      'Since you last looked',
      'Coming up'
    ])
      expect(card(container, label)).toBeTruthy();
    expect(
      within(card(container, 'Decide when you have time')).getByText(
        'nothing breaks if it waits'
      )
    ).toBeTruthy();
  });

  it('opens what waits for a decision from its tile', () => {
    const { container, a } = mount();
    const decide = card(container, 'Decide when you have time');
    expect(decide.querySelectorAll('[data-decide]')).toHaveLength(3);
    fireEvent.click(
      decide.querySelector('[data-decide="cinema"]') as HTMLElement
    );
    expect(a.onPage).toHaveBeenLastCalledWith('cinema');
    fireEvent.click(
      decide.querySelector('[data-decide="not-ready"]') as HTMLElement
    );
    expect(a.onQueue).toHaveBeenLastCalledWith('not-ready');
    fireEvent.click(
      decide.querySelector('[data-decide="refinement"]') as HTMLElement
    );
    expect(a.onPage).toHaveBeenLastCalledWith('refinement');
  });

  it('counts the last 24 hours without a mark and links to Activity', () => {
    const { container, a } = mount();
    const since = card(container, 'Since you last looked');
    expect(within(since).getByText('last 24 h')).toBeTruthy();
    for (const label of [
      'merged',
      'deployed',
      'tickets filed',
      'new Sentry',
      'agent runs',
      'spent'
    ])
      expect(within(since).getByText(label)).toBeTruthy();
    fireEvent.click(within(since).getByRole('button', { name: 'Activity →' }));
    expect(a.onPage).toHaveBeenLastCalledWith('activity');
  });

  it('says nothing is due without anything coming up', () => {
    const s = filled();
    s.data.planUsage = [];
    const { container } = mount(s);
    expect(card(container, 'Coming up').textContent).toContain(
      'Nothing is due.'
    );
  });

  it('lists what is due with its time, each opening its page', () => {
    const { container, a } = mount();
    const coming = card(container, 'Coming up');
    const first = coming.querySelector('li button') as HTMLElement;
    expect(first.querySelector('time')?.textContent).not.toBe('');
    fireEvent.click(first);
    expect(a.onPage).toHaveBeenCalledTimes(1);
  });
});

describe('Overview seen mark', () => {
  it('reads the mark when it shows and keeps now when it is left', () => {
    const stored = new Date(NOW.getTime() - 3 * 36e5).toISOString();
    const getItem = vi.fn().mockReturnValue(stored);
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem, setItem });
    const { container, unmount, rerender } = mount();
    expect(getItem).toHaveBeenCalledWith(OVERVIEW_SEEN_KEY);
    expect(
      within(card(container, 'Since you last looked')).queryByText('last 24 h')
    ).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    rerender(<div />);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls[0][0]).toBe(OVERVIEW_SEEN_KEY);
    expect(Number.isNaN(Date.parse(setItem.mock.calls[0][1]))).toBe(false);
    unmount();
  });

  it('draws and unmounts with a storage that throws', () => {
    const refuse = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    const { container, unmount } = mount();
    expect(
      within(card(container, 'Since you last looked')).getByText('last 24 h')
    ).toBeTruthy();
    expect(() => unmount()).not.toThrow();
  });
});

describe('Overview Sites', () => {
  const withTenants = (rows: Parameters<typeof payload>[0]): DeskState => {
    const s = filled();
    s.data.tenants = payload([...rows, shared()]);
    return s;
  };
  const failing = tenant('zed', {
    apps: [
      flyApp('cdwr-cms-zed', 'cms', {
        health: { ok: false, status: 503, ms: 90 }
      }),
      flyApp('cdwr-headless-zed', 'headless')
    ]
  });

  it('is green with all up, and no button', () => {
    const { container } = mount(
      withTenants([tenant('acme'), tenant('bee')]),
      actions(),
      platform(),
      TENANTS_NOW
    );
    const card = container.querySelector(
      '[data-widget="sites"]'
    ) as HTMLElement;
    expect(card.dataset.tone).toBe('ok');
    expect(within(card).getByText('All 2 up')).toBeTruthy();
    expect(card.querySelector('button')).toBeNull();
  });

  it('offers Restart and Revert for a site that is down, asking for the slug first', async () => {
    const s = withTenants([tenant('acme'), failing]);
    const { container, p } = mount(s, actions(), platform(), TENANTS_NOW);
    const card = container.querySelector(
      '[data-widget="sites"]'
    ) as HTMLElement;
    expect(card.dataset.tone).toBe('bad');
    expect(within(card).getByText('zed is down')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Restart' }));
    expect(p.send).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: 'Confirm: Restart cdwr-cms-zed'
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Type zed to confirm'), {
      target: { value: 'zed' }
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    expect(p.send).toHaveBeenCalledWith('nuc', 'restart', {
      tenant: 'zed',
      app: 'cdwr-cms-zed',
      sha: expect.any(String)
    });
  });

  it('reverts the same app through the rollback command', async () => {
    const s = withTenants([failing]);
    const { container, p } = mount(s, actions(), platform(), TENANTS_NOW);
    const card = container.querySelector(
      '[data-widget="sites"]'
    ) as HTMLElement;
    fireEvent.click(menuItem(card, 'Revert'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('previous release image');
    expect(document.activeElement).toBe(
      within(dialog).getByLabelText('Type zed to confirm')
    );
    fireEvent.change(within(dialog).getByLabelText('Type zed to confirm'), {
      target: { value: 'zed' }
    });
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: 'Confirm: Revert cdwr-cms-zed'
      })
    );
    expect(p.send).toHaveBeenCalledWith(
      'nuc',
      'rollback',
      expect.objectContaining({ tenant: 'zed', app: 'cdwr-cms-zed' })
    );
  });

  it('returns focus to the ⋯ button when the Revert dialog is cancelled', async () => {
    const { container } = mount(
      withTenants([failing]),
      actions(),
      platform(),
      TENANTS_NOW
    );
    const card = container.querySelector(
      '[data-widget="sites"]'
    ) as HTMLElement;
    fireEvent.click(menuItem(card, 'Revert'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(card.querySelector('[data-more]'))
    );
  });

  it('sends nothing when the slug typed is another', () => {
    const { container, p } = mount(
      withTenants([failing]),
      actions(),
      platform(),
      TENANTS_NOW
    );
    const card = container.querySelector(
      '[data-widget="sites"]'
    ) as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Restart' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Type zed to confirm'), {
      target: { value: 'acme' }
    });
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
    expect(p.send).not.toHaveBeenCalled();
  });

  it('disables the buttons without a control token or a host, and while one is pending', () => {
    const s = withTenants([failing]);
    for (const p of [
      platform({ can: false }),
      platform({ host: null }),
      platform({
        commands: new Map([
          ['restart cdwr-cms-zed', { state: 'pending', since: 0 }]
        ])
      })
    ]) {
      const { container } = mount(s, actions(), p, TENANTS_NOW);
      const card = container.querySelector(
        '[data-widget="sites"]'
      ) as HTMLElement;
      expect(
        (within(card).getAllByRole('button')[0] as HTMLButtonElement).disabled
      ).toBe(true);
      cleanup();
    }
  });
});
