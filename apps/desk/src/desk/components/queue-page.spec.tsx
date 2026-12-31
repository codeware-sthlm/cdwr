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

import { type Model, model } from '../model';
import type { DeskState, QueueTab } from '../state';
import type { QueueTreeNode } from '../types';
import { NOW, filled, waitsOf } from '../view/fixtures';
import { type Loop, loopsOf } from '../view/loops';

import { stubDom } from './dom-stubs';
import { HIDE_BELOW } from './hide-below';
import { notReadyCard, notReadyProps } from './not-ready-fixtures';
import type { NotReadyTabProps } from './not-ready-tab';
import { QueuePage, queueColumns } from './queue-page';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WATCH = {
  'COD-3': {
    pr: 7,
    state: 'open',
    threads: 0,
    conflicting: false,
    mergeable: 'MERGEABLE',
    ci: 'SUCCESS',
    copilot: 'none'
  }
};

/** The filled desk with COD-3's PR watched by `nuc` and the controls on */
const desk = (tab: QueueTab = 'all', ticket: string | null = null) => {
  const s = filled();
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: [{ host: 'nuc', at: NOW.toISOString(), watch: WATCH }]
    };
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  s.ui.queueTab = tab;
  s.ui.queueTicket = ticket;
  return s;
};

const mount = (
  s: DeskState,
  pane: boolean | null = null,
  notReady: NotReadyTabProps = notReadyProps(),
  loops?: readonly Loop[]
) => {
  const on = {
    onTab: vi.fn(),
    onSelect: vi.fn(),
    onPrs: vi.fn(),
    onPress: vi.fn(),
    onCopy: vi.fn(),
    onSites: vi.fn(),
    onClose: vi.fn()
  };
  const m = model(s, NOW);
  const waits = waitsOf(s);
  const utils = render(
    <QueuePage
      m={m}
      state={s}
      now={NOW}
      {...on}
      waits={waits}
      loops={loops ?? (m.runs ? loopsOf(m, s.details, NOW, [], waits) : [])}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
      notReady={notReady}
    />
  );
  return { ...utils, ...on };
};

const rowOf = (c: HTMLElement, ticket: string) =>
  c.querySelector<HTMLElement>(`tr[data-ticket="${ticket}"]`);

describe('QueuePage tabs', () => {
  it('names a tab panel from the selected tab', () => {
    mount(desk('table'));
    const id = screen
      .getByRole('tab', { selected: true })
      .getAttribute('aria-controls');
    expect(document.getElementById(id ?? '')?.getAttribute('role')).toBe(
      'tabpanel'
    );
  });

  it('has a tab per view, with the counts, and the current one selected', () => {
    mount(desk('table'));
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('data-tab'))).toEqual([
      'table',
      'board',
      'prs',
      'loops',
      'not-ready',
      'all'
    ]);
    expect(
      tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.textContent
    ).toContain('On the table');
    // Open PRs counts against the limit as the scheduler does, parked PRs included
    expect(screen.getByRole('tab', { name: /Open PRs/ }).textContent).toBe(
      'Open PRs2/5'
    );
    expect(screen.getByRole('tab', { name: /All open/ }).textContent).toContain(
      '4'
    );
  });

  it('asks for the tab that was pressed', () => {
    const { onTab } = mount(desk('all'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Open PRs/ }), {
      button: 0
    });
    expect(onTab).toHaveBeenCalledWith('prs');
  });

  it('has no Tree tab, the tree lives on the Tickets page', () => {
    mount(desk('all'));
    expect(screen.queryByRole('tab', { name: 'Tree' })).toBeNull();
  });
});

describe('QueuePage table', () => {
  it('lists the tickets of the tab, the ticket, title, status, PR, host and age', () => {
    const { container } = mount(desk('prs'));
    const cells = [...(rowOf(container, 'COD-3')?.cells ?? [])].map(
      (c) => c.textContent
    );
    expect(cells).toEqual([
      'COD-3',
      'Title of COD-3',
      'queued',
      '#7',
      'nuc',
      '28 d'
    ]);
    expect(
      [...container.querySelectorAll('thead th')].map((h) => h.textContent)
    ).toEqual(['Ticket', 'Title', 'Status', 'PR', 'Host', 'Age']);
  });

  it('hides columns by the width of the list, never the ticket or the title', () => {
    const { container } = mount(desk('table'));
    expect(container.querySelector('table')?.closest('.\\@container')).not.toBe(
      null
    );
    const noop = vi.fn();
    const columns = queueColumns({
      m: { slots: [] } as unknown as Model,
      table: true,
      onSelect: noop,
      onPrs: noop,
      onCopy: noop
    });
    expect(
      columns.map((c) => [
        typeof c.label === 'string' ? c.label : c.key,
        c.hideBelow
      ])
    ).toEqual([
      ['Ticket', undefined],
      ['Title', undefined],
      ['Status', 'sm'],
      ['Waits on', '3xl'],
      ['PR', 'xl'],
      ['Host', '4xl'],
      ['Age', '3xl']
    ]);
    const head = (name: string) =>
      [...container.querySelectorAll('thead th')].find(
        (h) => h.textContent === name
      );
    for (const c of columns)
      if (typeof c.label === 'string' && c.hideBelow)
        expect(head(c.label)?.className).toContain(HIDE_BELOW[c.hideBelow]);
    for (const name of ['Ticket', 'Title'])
      expect(head(name)?.className).not.toContain('@max-');
    expect(rowOf(container, 'COD-3')?.cells[1].className).toContain('min-w-32');
  });

  it('selects a row on a click and on Enter, and marks the selected one', () => {
    const { container, onSelect } = mount(desk('all', 'COD-2'));
    fireEvent.click(rowOf(container, 'COD-1') as HTMLElement);
    expect(onSelect).toHaveBeenLastCalledWith('COD-1');
    fireEvent.keyDown(rowOf(container, 'COD-3') as HTMLElement, {
      key: 'Enter'
    });
    expect(onSelect).toHaveBeenLastCalledWith('COD-3');
    expect(rowOf(container, 'COD-2')?.getAttribute('data-state')).toBe(
      'selected'
    );
    expect(rowOf(container, 'COD-1')?.hasAttribute('data-state')).toBe(false);
  });

  it('filters by title or id, by status and by host', () => {
    const { container } = mount(desk('all'));
    const shown = () =>
      [...container.querySelectorAll('tbody tr')].map((r) =>
        r.getAttribute('data-ticket')
      );
    expect(shown()).toEqual(['COD-1', 'COD-2', 'COD-3', 'COD-4']);
    fireEvent.change(screen.getByLabelText('Filter by title or id'), {
      target: { value: 'cod-3' }
    });
    expect(shown()).toEqual(['COD-3']);
    fireEvent.change(screen.getByLabelText('Filter by title or id'), {
      target: { value: 'nothing like it' }
    });
    expect(screen.getByText('No ticket matches the filter')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(shown()).toHaveLength(4);
  });

  it('picks a host and a status from the selects', () => {
    const { container } = mount(desk('all'));
    const shown = () =>
      [...container.querySelectorAll('tbody tr')].map((r) =>
        r.getAttribute('data-ticket')
      );
    const pick = (label: string, option: string) => {
      fireEvent.keyDown(screen.getByRole('combobox', { name: label }), {
        key: 'Enter'
      });
      fireEvent.click(screen.getByRole('option', { name: option }));
    };
    pick('Host', 'nuc');
    expect(shown()).toEqual(['COD-3']);
    pick('Host', 'Host: any');
    pick('Status', 'Todo');
    expect(shown()).toHaveLength(4);
  });

  it.each([
    ['table', 'Nothing on the table'],
    ['prs', 'No open PR']
  ] as const)('says so on the %s tab with nothing in it', (tab, text) => {
    const s = desk(tab);
    s.data.runs = s.data.runs && {
      ...s.data.runs,
      qv: s.data.runs.qv && {
        ...s.data.runs.qv,
        next: [],
        parked: [],
        sessions: [],
        table: { before: [], label: [], after: [] }
      }
    };
    s.data.ideas = [];
    mount(s);
    expect(screen.getByText(text)).not.toBeNull();
  });

  it('waits for the queue view before it says anything', () => {
    const s = desk('table');
    s.data.runs = null;
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
  });
});

describe('QueuePage Loops', () => {
  const HOUR = 36e5;
  const ago = (hours: number) =>
    new Date(NOW.getTime() - hours * HOUR).toISOString();
  const loop = (over: Partial<Loop> & Pick<Loop, 'id'>): Loop => ({
    kind: 'plan',
    group: 'waiting',
    ticket: 'COD-1',
    since: ago(1),
    title: null,
    why: 'waits on you',
    detail: null,
    action: null,
    ...over
  });
  const LOOPS = [
    loop({
      id: 'plan:COD-1',
      since: ago(2),
      title: 'The desk chat proposes ticket edits as cards',
      why: 'asks a plan',
      detail: '4 steps'
    }),
    loop({
      id: 'deploy:nuc:agent',
      kind: 'deploy-failed',
      group: 'broken',
      ticket: null,
      since: ago(30),
      why: 'nuc agent image rolled back'
    }),
    loop({
      id: 'approved:COD-3',
      kind: 'approved',
      group: 'watching',
      ticket: 'COD-3',
      why: 'approved, merging'
    })
  ];
  const shown = (container: HTMLElement) =>
    [...container.querySelectorAll('tbody tr')].map((r) =>
      r.getAttribute('data-loop')
    );
  const pick = (label: string, option: string) => {
    fireEvent.keyDown(screen.getByRole('combobox', { name: label }), {
      key: 'Enter'
    });
    fireEvent.click(screen.getByRole('option', { name: option }));
  };

  it('lists a loop per row, broken first, with kind, title, detail and since', () => {
    const { container } = mount(desk('loops'), null, undefined, LOOPS);
    expect(shown(container)).toEqual([
      'deploy:nuc:agent',
      'plan:COD-1',
      'approved:COD-3'
    ]);
    expect(
      [...container.querySelectorAll('thead th')].map((h) => h.textContent)
    ).toEqual(['Kind', 'Loop', 'Since', 'Action']);
    const cells = [
      ...(container.querySelector<HTMLTableRowElement>(
        'tr[data-loop="plan:COD-1"]'
      )?.cells ?? [])
    ].map((c) => c.textContent);
    expect(cells.slice(0, 2)).toEqual([
      'Plan',
      'COD-1 · The desk chat proposes ticket edits as cards4 steps'
    ]);
    expect(cells[2]).not.toBe('');
    expect(screen.getByRole('tab', { name: /Loops/ }).textContent).toBe(
      'Loops3'
    );
  });

  it('filters by group and by kind', () => {
    const { container } = mount(desk('loops'), null, undefined, LOOPS);
    pick('Group', 'Watching');
    expect(shown(container)).toEqual(['approved:COD-3']);
    pick('Group', 'Group: any');
    pick('Kind', 'Plan');
    expect(shown(container)).toEqual(['plan:COD-1']);
    pick('Group', 'Broken');
    expect(screen.getByText('No loop matches the filter')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(shown(container)).toHaveLength(3);
  });

  it('says so with no loop open', () => {
    mount(desk('loops'), null, undefined, []);
    expect(screen.getByText('No open loop')).not.toBeNull();
  });

  it('waits for the queue view before it says anything', () => {
    const s = desk('loops');
    s.data.runs = null;
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
  });

  it('opens the pane of a ticket row, and Sites › Deploys for a deploy row', () => {
    const { container, onSelect, onSites } = mount(
      desk('loops'),
      null,
      undefined,
      LOOPS
    );
    fireEvent.click(
      container.querySelector('tr[data-loop="plan:COD-1"]') as HTMLElement
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('COD-1');
    fireEvent.click(
      container.querySelector('tr[data-loop="deploy:nuc:agent"]') as HTMLElement
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSites).toHaveBeenCalledWith('deploys');
  });

  it('opens nothing for a ticketless loop with nowhere to go', () => {
    const { container, onSelect, onSites } = mount(
      desk('loops'),
      null,
      undefined,
      [loop({ id: 'gap:cleanup', kind: 'gap', group: 'broken', ticket: null })]
    );
    const row = container.querySelector(
      'tr[data-loop="gap:cleanup"]'
    ) as HTMLElement;
    expect(row.tabIndex).toBe(-1);
    fireEvent.click(row);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSites).not.toHaveBeenCalled();
  });

  it('gives a ticket row the menu and the primary of its Needs you row', () => {
    const { container } = mount(desk('loops'));
    expect(
      screen.getByRole('button', { name: 'More actions for COD-3' })
    ).not.toBeNull();
    // A label loop's action is no merge, rerun, approve or answer, yet keeps its button
    expect(
      container.querySelector('tr[data-loop="label:COD-6"] [data-press]')
    ).not.toBeNull();
    // The button that moves the loop is filled: Merge, Label
    const filled = (loop: string) =>
      container
        .querySelector(`tr[data-loop="${loop}"] [data-press]`)
        ?.classList.contains('bg-primary');
    expect(filled('review:COD-3')).toBe(true);
    expect(filled('label:COD-6')).toBe(true);
  });

  it('lists a snoozed row apart, with its Wake', () => {
    const s = desk('loops');
    // No gate activity, so the snooze still holds
    if (s.data.activity) s.data.activity = { ...s.data.activity, rows: [] };
    s.data.snoozes = [
      {
        ticket: 'COD-3',
        kind: 'review',
        event_at: null,
        at: NOW.toISOString(),
        actor: 'desk'
      }
    ];
    const { container, onPress } = mount(s);
    expect(rowOf(container, 'COD-3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Snoozed · 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Wake COD-3' }));
    expect(onPress).toHaveBeenCalledWith({ kind: 'wake', ticket: 'COD-3' });
  });
});

describe('QueuePage On the table', () => {
  it('heads each group, and says what each row waits on', () => {
    const { container } = mount(desk('table'));
    expect(
      [...container.querySelectorAll('tbody tr')].map(
        (r) => r.getAttribute('data-group') ?? r.getAttribute('data-ticket')
      )
    ).toEqual(['waiting', 'COD-2', 'COD-3', 'next', 'COD-1']);
    expect(
      [...container.querySelectorAll('tr[data-group]')].map(
        (r) => r.textContent
      )
    ).toEqual(['Waiting', 'Next']);
    expect(
      [...container.querySelectorAll('thead th')].map((h) => h.textContent)
    ).toEqual(['Ticket', 'Title', 'Status', 'Waits on', 'PR', 'Host', 'Age']);
    expect(rowOf(container, 'COD-2')?.textContent).toContain('CI');
    expect(rowOf(container, 'COD-3')?.textContent).toContain('Håkan’s review');
  });

  it('opens Open PRs with the ticket from its PR, without selecting the row', () => {
    const { container, onPrs, onSelect } = mount(desk('table'));
    const row = rowOf(container, 'COD-3') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /PR 7/ }));
    expect(onPrs).toHaveBeenCalledWith('COD-3');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('links a parked ticket’s PR too, since Open PRs lists it', () => {
    const { container, onPrs } = mount(desk('table'));
    const row = rowOf(container, 'COD-2') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /PR 5/ }));
    expect(onPrs).toHaveBeenCalledWith('COD-2');
  });

  describe('with a parent chain', () => {
    const node = (
      ticket: string,
      children: QueueTreeNode[] = []
    ): QueueTreeNode => ({
      ticket,
      title: null,
      state: 'started',
      label: null,
      pr: null,
      position: null,
      waiting: false,
      blockers: [],
      gaps: [],
      children
    });
    // COD-3 is worked under COD-11, which is under COD-10
    const withParents = () => {
      const s = desk('table');
      const qv = s.data.runs?.qv;
      if (s.data.runs && qv)
        s.data.runs = {
          ...s.data.runs,
          qv: {
            ...qv,
            tree: [node('COD-10', [node('COD-11', [node('COD-3')])])]
          }
        };
      return s;
    };

    it('names the parents under the title, nearest first', () => {
      const { container } = mount(withParents());
      expect(rowOf(container, 'COD-3')?.textContent).toContain(
        'under COD-11 › COD-10'
      );
    });

    it('opens a parent’s pane without selecting the row', () => {
      const { container, onSelect } = mount(withParents());
      const row = rowOf(container, 'COD-3') as HTMLElement;
      fireEvent.click(within(row).getByRole('button', { name: /Open COD-10/ }));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith('COD-10');
    });

    it('draws no line on a row without a parent', () => {
      const { container } = mount(withParents());
      for (const ticket of ['COD-2', 'COD-1'])
        expect(
          within(rowOf(container, ticket) as HTMLElement).queryByRole(
            'button',
            { name: /a parent of/ }
          )
        ).toBeNull();
    });
  });
});

describe('QueuePage rows', () => {
  it('gives each row a stable id for focus to return to', () => {
    const { container } = mount(desk('all'));
    expect(rowOf(container, 'COD-1')?.id).toBe('queue-row-COD-1');
  });
});

describe('QueuePage pane', () => {
  it('draws the pane beside the table, and keeps the table off a narrow screen', () => {
    const { container } = mount(desk('all', 'COD-1'), true);
    expect(screen.getByLabelText('Pane')).not.toBeNull();
    expect(
      container
        .querySelector('[data-slot="tabs"]')
        ?.parentElement?.className.includes('max-xl:hidden')
    ).toBe(true);
  });

  it('draws no pane without a selection', () => {
    mount(desk('all', null), true);
    expect(screen.queryByLabelText('Pane')).toBeNull();
  });
});

describe('QueuePage Not ready', () => {
  const two = () =>
    notReadyProps([
      notReadyCard('COD-7', { whyFirst: 'Oldest' }),
      notReadyCard('COD-2', { whyFirst: 'Blocks COD-9' })
    ]);

  it('has a Not ready tab with the deck count', () => {
    mount(desk('not-ready'), null, two());
    expect(screen.getByRole('tab', { name: /Not ready/ }).textContent).toBe(
      'Not ready2'
    );
  });

  it('lists the cards in deck order with why each comes first', () => {
    const { container } = mount(desk('not-ready'), null, two());
    const rows = [...container.querySelectorAll('tr[data-ticket]')];
    expect(rows.map((r) => r.getAttribute('data-ticket'))).toEqual([
      'COD-7',
      'COD-2'
    ]);
    expect(rows[1]?.textContent).toContain('Blocks COD-9');
    expect(rows[1]?.textContent).toContain('Title COD-2');
    expect(rowOf(container, 'COD-7')?.id).toBe('queue-row-COD-7');
  });

  it('selects a card on a click', () => {
    const { container, onSelect } = mount(desk('not-ready'), null, two());
    const row = rowOf(container, 'COD-2');
    if (!row) throw new Error('no row');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('COD-2');
  });

  it('says so with no card on the deck', () => {
    mount(desk('not-ready'));
    expect(screen.getByText('No ticket waits for a decision')).not.toBeNull();
  });

  it('opens the card with its moves, without the phone’s browse legend', () => {
    mount(desk('not-ready', 'COD-2'), null, two());
    const pane = screen.getByLabelText('Not ready COD-2');
    expect(within(pane).getByText('Title COD-2')).not.toBeNull();
    expect(within(pane).getByRole('button', { name: 'Ready' })).not.toBeNull();
    expect(pane.textContent).not.toContain('Previous, Next and a swipe');
  });

  it('sends Ready and opens the next card when it took', async () => {
    const props = two();
    const { onSelect, onClose } = mount(
      desk('not-ready', 'COD-7'),
      null,
      props
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ready' }));
    expect(props.actions.ready).toHaveBeenCalledWith('COD-7');
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('COD-2'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes the pane when the last card is moved', async () => {
    const props = notReadyProps([notReadyCard('COD-7')]);
    const { onSelect, onClose } = mount(
      desk('not-ready', 'COD-7'),
      null,
      props
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ready' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('draws the pane prop for a ticket that is not on the deck', () => {
    mount(desk('not-ready', 'COD-1'), true, two());
    expect(screen.getByLabelText('Pane')).not.toBeNull();
    expect(screen.queryByLabelText('Not ready COD-1')).toBeNull();
  });

  it('folds the put-off tickets below, and clears one', () => {
    const props = notReadyProps(
      [notReadyCard('COD-7')],
      [
        {
          ticket: 'COD-9',
          title: 'Nine',
          until: '2027-01-03',
          label: 'until 3 Jan'
        }
      ]
    );
    mount(desk('not-ready'), null, props);
    const fold = screen.getByTestId('later-list');
    expect(fold.textContent).toContain('COD-9');
    fireEvent.click(within(fold).getByRole('button', { name: 'Clear' }));
    expect(props.actions.clearLater).toHaveBeenCalledWith('COD-9');
  });
});
