// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import { AGENT_TABS, type AgentTab, type DeskState } from '../state';
import { NOW, filled } from '../view/fixtures';

import { AgentPage } from './agent-page';
import { stubDom } from './dom-stubs';
import type { HealthActions } from './health';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const target = { supabaseUrl: 'https://x.supabase.co', controlToken: 't' };

const desk = (
  tab: AgentTab = 'session',
  id: string | null = null,
  controls = false
): DeskState => {
  const s = filled();
  s.ui.agentTab = tab;
  s.ui.agentId = id;
  if (controls) s.controls.target = target;
  return s;
};

const session = (host: string, kind: string, ago: number) =>
  ({
    id: `${host}-${kind}`,
    host,
    kind,
    last_seen: new Date(NOW.getTime() - ago * 6e4).toISOString()
  }) as never;

const mount = (s: DeskState, pane = false, frozen = false) => {
  const actions = {
    problem: vi.fn(),
    tab: vi.fn(),
    pause: vi.fn(),
    run: vi.fn(),
    step: vi.fn(),
    apply: vi.fn(),
    hold: { step: vi.fn(), apply: vi.fn() },
    notifications: vi.fn()
  } satisfies HealthActions;
  const on = { onTab: vi.fn(), onSelect: vi.fn(), onFlight: vi.fn() };
  const flow = { onNeeds: vi.fn(), onTicket: vi.fn(), onDismiss: vi.fn() };
  const utils = render(
    <AgentPage
      m={model(s, NOW)}
      state={s}
      now={NOW}
      {...on}
      actions={actions}
      flow={flow}
      problems={
        <>
          <p data-testid="problems">problems</p>
          {/* As app.tsx draws it */}
          {frozen ? <h2 id="frozen-label">FROZEN AT 12:00</h2> : null}
        </>
      }
      frozen={frozen}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
    />
  );
  return { ...utils, ...on, actions, flow };
};

const header = (c: HTMLElement) =>
  c.querySelector<HTMLElement>('[data-agent-header]') as HTMLElement;

describe('AgentPage tabs', () => {
  it('names a tab panel from the selected tab', () => {
    mount(desk('timers'));
    const id = screen
      .getByRole('tab', { selected: true })
      .getAttribute('aria-controls');
    expect(document.getElementById(id ?? '')?.getAttribute('role')).toBe(
      'tabpanel'
    );
  });

  it('has a tab per view, in order, the current one selected', () => {
    mount(desk('timers'));
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('data-tab'))).toEqual([
      ...AGENT_TABS
    ]);
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Session',
      'Runs',
      'Scheduler',
      'Timers',
      'Plan usage',
      'Effort',
      'Shipped',
      'Flow',
      'Hosts'
    ]);
    expect(
      tabs.filter((t) => t.getAttribute('aria-selected') === 'true')
    ).toHaveLength(1);
    expect(tabs[3].getAttribute('aria-selected')).toBe('true');
  });

  it('asks for a tab on its trigger', () => {
    const { onTab } = mount(desk());
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Hosts' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Hosts' }));
    expect(onTab).toHaveBeenCalledWith('hosts');
  });

  it('draws the problems slot above the tabs', () => {
    const { container } = mount(desk());
    const problems = screen.getByTestId('problems');
    const tabs = container.querySelector('[role="tablist"]') as HTMLElement;
    expect(
      problems.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it.each(['session', 'timers', 'plan', 'effort', 'shipped'] as const)(
    'draws the %s tab as one body card',
    (tab) => {
      const { container } = mount(desk(tab));
      expect(container.querySelectorAll('[data-agent-body]')).toHaveLength(1);
      expect(container.querySelector('[data-run]')).toBeNull();
      expect(container.querySelector('[data-host]')).toBeNull();
    }
  );

  it('draws the Scheduler tab as its body and the controls', () => {
    const { container } = mount(desk('scheduler'));
    expect(container.querySelectorAll('[data-agent-body]')).toHaveLength(1);
    expect(
      [...container.querySelectorAll('h2.cap-label')].map((e) => e.textContent)
    ).toEqual(['CONTROLS']);
  });

  it('draws the Runs tab as the figures and a table of the runs', () => {
    const { container } = mount(desk('runs'));
    const rows = container.querySelectorAll<HTMLElement>('tr[data-run]');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(`agent-row-${rows[0].dataset.run}`);
    expect(rows[0].textContent).toContain('failed');
    expect(rows[0].textContent).toContain('COD-1');
    // Still open: it has no end
    expect(rows[0].textContent).toContain('running');
  });

  it('draws the cost and turns of a run, amber over $10, and a dash for what it records none of', () => {
    const s = desk('runs');
    const r = s.data.runs;
    const row = r?.rows[0];
    if (r && row)
      r.rows = [
        { ...row, started: 'a', detail: 'x · $10.88 in 157 turns' },
        { ...row, started: 'b', detail: 'x · $3.50 in ? turns' },
        { ...row, started: 'c', detail: 'x' }
      ];
    const { container } = mount(s);
    expect(
      [...container.querySelectorAll('thead th')].map((h) => h.textContent)
    ).toEqual(['When', 'Outcome', 'Ticket', 'Took', 'Cost', 'Turns']);
    const cells = (id: string, key: 'cost' | 'turns') =>
      container.querySelector<HTMLElement>(
        `tr[data-run="${id}"] [data-${key}]`
      ) as HTMLElement;
    expect(cells('a', 'cost').textContent).toBe('$10.88');
    expect(cells('a', 'cost').className).toContain('text-warn-text');
    expect(cells('a', 'turns').textContent).toBe('157');
    expect(cells('b', 'cost').textContent).toBe('$3.50');
    expect(cells('b', 'cost').className).not.toContain('text-warn-text');
    expect(cells('b', 'turns').textContent).toBe('–');
    expect(cells('c', 'cost').textContent).toBe('–');
    expect(cells('c', 'turns').textContent).toBe('–');
  });

  it('says so on the Runs tab before the runs arrive, and when none did anything', () => {
    const loading = desk('runs');
    loading.data.runs = null;
    mount(loading);
    expect(screen.getByText('Loading…')).toBeTruthy();
    cleanup();
    const none = desk('runs');
    if (none.data.runs) none.data.runs = { ...none.data.runs, rows: [] };
    mount(none);
    expect(screen.getByText('No run did anything yet')).toBeTruthy();
  });

  it('draws the Hosts tab as the checks, the CPU of the day and a table of the hosts', () => {
    const s = desk('hosts');
    s.data.sessions = [session('mac', 'attended', 1)];
    const { container } = mount(s);
    expect(container.querySelector('.pf-stats')).not.toBeNull();
    expect(
      [...container.querySelectorAll<HTMLElement>('tr[data-host]')].map(
        (r) => r.dataset.host
      )
    ).toEqual(['nuc', 'mac']);
    const nuc = container.querySelector('tr[data-host="nuc"]') as HTMLElement;
    expect(nuc.textContent).toContain('runs the queue');
    expect(nuc.textContent).toContain('busy');
    expect(
      container.querySelector('tr[data-host="mac"]')?.textContent
    ).toContain('attended sessions');
  });

  it('says so on the Hosts tab when no host has reported', () => {
    const s = desk('hosts');
    s.data.hostMetrics = [];
    mount(s);
    expect(screen.getByText('No host has reported yet')).toBeTruthy();
  });
});

describe('AgentPage rows', () => {
  it('opens a run on a click, Enter and Space of its row, and not on a key of what is inside it', () => {
    const { container, onSelect } = mount(desk('runs'));
    const row = container.querySelector('tr[data-run]') as HTMLElement;
    const id = row.dataset.run;
    fireEvent.click(row);
    expect(onSelect).toHaveBeenLastCalledWith(id);
    onSelect.mockClear();
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith(id);
    onSelect.mockClear();
    fireEvent.keyDown(row, { key: 'a' });
    fireEvent.keyDown(row.querySelector('td') as HTMLElement, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens a host the same way', () => {
    const { container, onSelect } = mount(desk('hosts'));
    const row = container.querySelector('tr[data-host="nuc"]') as HTMLElement;
    expect(row.tabIndex).toBe(0);
    fireEvent.click(row);
    expect(onSelect).toHaveBeenLastCalledWith('nuc');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('marks the selected row', () => {
    const started = desk().data.runs?.rows[0]?.started ?? '';
    const { container } = mount(desk('runs', started, false), true);
    const row = container.querySelector('tr[data-run]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.getAttribute('data-state')).toBe('selected');
  });

  it('marks no row while no pane is open', () => {
    const { container } = mount(desk('runs'));
    const row = container.querySelector('tr[data-run]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBeNull();
  });
});

describe('AgentPage pane', () => {
  it('draws the pane beside the list, and hides the list on a narrow screen', () => {
    const { container } = mount(desk('hosts', 'nuc'), true);
    expect(screen.getByLabelText('Pane')).toBeTruthy();
    const list = container
      .querySelector('[role="tablist"]')
      ?.closest('.max-xl\\:hidden');
    expect(list).not.toBeNull();
  });

  it('keeps the list in view without a pane', () => {
    const { container } = mount(desk('hosts'));
    expect(screen.queryByLabelText('Pane')).toBeNull();
    expect(container.querySelector('.max-xl\\:hidden')).toBeNull();
  });

  it('keeps the list in view for an id that has no pane to show', () => {
    const { container } = mount(desk('hosts', 'ghost'), false);
    expect(screen.queryByLabelText('Pane')).toBeNull();
    expect(container.querySelector('.max-xl\\:hidden')).toBeNull();
  });
});

describe('AgentPage header', () => {
  it('shows the limit meter and no effort meter', () => {
    const { container } = mount(desk());
    const h = within(header(container));
    expect(container.querySelector('[data-w="limit"]')).not.toBeNull();
    expect(h.queryByText(/effort/i)).toBeNull();
  });

  it('opens Queue › Open PRs from the PR meter', () => {
    const { container, onFlight } = mount(desk());
    fireEvent.click(container.querySelector('[data-w="limit"]') as HTMLElement);
    expect(onFlight).toHaveBeenCalledTimes(1);
  });

  it('draws Pause and Run now only with a control token', () => {
    const read = mount(desk());
    expect(header(read.container).querySelector('[data-cmd]')).toBeNull();
    expect(header(read.container).textContent).toContain(
      'Queue running · read-only'
    );
    cleanup();
    const on = mount(desk('session', null, true));
    const h = header(on.container);
    expect(h.querySelector('[data-cmd="pause"]')?.textContent).toBe('Pause');
    expect(h.textContent).not.toContain('read-only');
    fireEvent.click(h.querySelector('[data-cmd="pause"]') as HTMLElement);
    expect(on.actions.pause).toHaveBeenCalledWith('pause');
    fireEvent.click(h.querySelector('[data-cmd="run"]') as HTMLElement);
    expect(on.actions.run).toHaveBeenCalledTimes(1);
  });

  it('offers Resume while the queue is paused', () => {
    const s = desk('session', null, true);
    const r = s.data.runs;
    if (r?.job) r.job = { ...r.job, paused: true };
    const { container, actions } = mount(s);
    const resume = header(container).querySelector(
      '[data-cmd="resume"]'
    ) as HTMLElement;
    expect(resume.textContent).toBe('Resume');
    expect(header(container).querySelector('[data-cmd="pause"]')).toBeNull();
    fireEvent.click(resume);
    expect(actions.pause).toHaveBeenCalledWith('resume');
  });

  it('says the queue is paused, read-only, without a token', () => {
    const s = desk();
    const r = s.data.runs;
    if (r?.job) r.job = { ...r.job, paused: true };
    const { container } = mount(s);
    expect(header(container).textContent).toContain('Queue paused · read-only');
  });

  it('says what the usage gate holds, and nothing when it holds nothing', () => {
    const none = mount(desk());
    expect(
      header(none.container).querySelector('[data-usage-hold]')
    ).toBeNull();
    none.unmount();
    const s = desk();
    const r = s.data.runs;
    if (r?.job)
      r.job = {
        ...r.job,
        hold: { group: 'background', text: '7-day projected 92%' }
      };
    const { container } = mount(s);
    expect(header(container).textContent).toContain(
      'Held: background, 7-day projected 92%'
    );
  });

  it('draws no buttons before the runs arrive', () => {
    const s = desk('session', null, true);
    s.data.runs = null;
    const { container } = mount(s);
    expect(header(container).querySelector('[data-cmd]')).toBeNull();
    expect(header(container).textContent).not.toContain('read-only');
  });
});

describe('AgentPage frozen', () => {
  it('marks the header and tabs with the dashed rule and the frozen label, at full contrast', () => {
    const { container } = mount(desk(), false, true);
    const frozen = [...container.querySelectorAll<HTMLElement>('.frozen')];
    expect(frozen).toHaveLength(2);
    expect(frozen[0].contains(header(container))).toBe(true);
    expect(frozen[1].querySelector('[role="tablist"]')).not.toBeNull();
    for (const w of frozen) {
      expect(w.className).toContain('border-dashed');
      expect(w.className).toContain('border-muted-foreground');
      expect(w.className).not.toMatch(/opacity/);
    }
    expect(
      screen.getAllByRole('group', { description: 'FROZEN AT 12:00' })
    ).toEqual(frozen);
  });

  it('draws none of it while live', () => {
    const { container } = mount(desk());
    expect(container.querySelector('.frozen')).toBeNull();
    expect(container.querySelector('[aria-describedby]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/opacity-45/);
  });
});
