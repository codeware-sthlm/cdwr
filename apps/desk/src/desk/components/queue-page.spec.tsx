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
import { NOW, filled, gap, runs, view, waitsOf } from '../view/fixtures';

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
  notReady: NotReadyTabProps = notReadyProps()
) => {
  const on = {
    onTab: vi.fn(),
    onSelect: vi.fn(),
    onPrs: vi.fn(),
    onPress: vi.fn(),
    onCopy: vi.fn(),
    onSnoozedOpen: vi.fn(),
    onNeedsMode: vi.fn(),
    onClose: vi.fn()
  };
  const utils = render(
    <QueuePage
      m={model(s, NOW)}
      state={s}
      now={NOW}
      {...on}
      waits={waitsOf(s)}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
      notReady={notReady}
    />
  );
  return { ...utils, ...on };
};

describe('QueuePage gap rows', () => {
  const audit = () => {
    const s = desk('needs');
    s.data.runs = runs(
      view({
        audit: [
          gap('COD-898', 'stale-claim', {
            fix: 'Start `cdwr agent attend COD-898`'
          }),
          gap('COD-801', 'label-on-closed'),
          gap('COD-802', 'label-on-closed')
        ]
      })
    );
    return s;
  };

  it('copies the fix command without selecting the row', () => {
    const { container, onCopy, onSelect } = mount(audit());
    const row = rowOf(container, 'COD-898') as HTMLElement;
    const code = row.querySelector('[data-command]');
    fireEvent.click(within(row).getByRole('button', { name: /^Copy cdwr/ }));
    expect(onCopy).toHaveBeenCalledWith('cdwr agent attend COD-898', code);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('lists the closed tickets of the cleanup row, each opening its pane', () => {
    const { container, onSelect } = mount(audit());
    const row = rowOf(container, 'cleanup') as HTMLElement;
    const list = row.querySelector('[data-gap-tickets]') as HTMLElement;
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(within(list).getByRole('button', { name: 'COD-802' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('COD-802');
  });
});

describe('QueuePage dismissed gaps', () => {
  const dismissed = () => {
    const s = desk('needs');
    s.data.runs = runs(
      view({
        audit: [
          gap('COD-898', 'stale-claim', { id: 'COD-898:stale-claim' }),
          gap('COD-899', 'two-labels', { id: 'COD-899:two-labels' })
        ]
      })
    );
    s.data.gapDismissals = [
      {
        gap_id: 'COD-898:stale-claim',
        at: NOW.toISOString(),
        actor: 'desk',
        note: 'known'
      }
    ];
    return s;
  };

  it('drops the dismissed gap from the Needs tab and folds it under Dismissed', () => {
    const { container, onPress } = mount(dismissed());
    expect(rowOf(container, 'COD-898')).toBeNull();
    expect(rowOf(container, 'COD-899')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Dismissed \(1\)/ }));
    const item = container.querySelector(
      '[data-dismissed-gap="COD-898:stale-claim"]'
    );
    expect(item?.textContent).toContain('known');
    const restore = container.querySelector<HTMLElement>(
      '[data-restore-gap="COD-898:stale-claim"]'
    );
    if (restore) fireEvent.click(restore);
    expect(onPress).toHaveBeenCalledWith({
      kind: 'gap-restore',
      gap: 'COD-898:stale-claim'
    });
  });

  it('shows no fold without a dismissed gap', () => {
    mount(desk('needs'));
    expect(screen.queryByRole('button', { name: /Dismissed/ })).toBeNull();
  });
});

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
      'needs',
      'table',
      'board',
      'prs',
      'handoffs',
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
      actions: true,
      onSelect: noop,
      onPrs: noop,
      onPress: noop,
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
      ['Age', '3xl'],
      ['actions', undefined]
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
    ['needs', 'Nothing waits on you'],
    ['table', 'Nothing on the table'],
    ['prs', 'No open PR'],
    ['handoffs', 'No hand-off left']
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

describe('QueuePage Needs you', () => {
  it('shows each row’s button and its menu, and presses them without selecting the row', () => {
    const { container, onPress, onSelect } = mount(desk('needs'));
    const row = rowOf(container, 'COD-3') as HTMLElement;
    expect(row.textContent).toContain('Review');
    fireEvent.click(within(row).getByRole('button', { name: 'Merge' }));
    expect(onPress).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'merge', ticket: 'COD-3', pr: 7 })
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(
      within(row).getByRole('button', { name: 'More actions for COD-3' })
    ).not.toBeNull();
  });

  it('keeps a menu slot in every row, the ⋯ or an empty one, so the buttons line up', () => {
    const { container } = mount(desk('needs'));
    // Only a row with buttons has an actions cell
    const all = [...container.querySelectorAll<HTMLElement>('tbody tr')].filter(
      (r) => r.querySelector('[data-press]')
    );
    expect(all.length).toBeGreaterThan(0);
    for (const row of all) {
      const more = row.querySelectorAll('[data-more]').length;
      const slots = [...row.querySelectorAll('[data-menu-slot]')];
      expect(more + slots.length).toBe(1);
      for (const slot of slots)
        expect(slot.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('has an actions column only on this tab', () => {
    const { container } = mount(desk('needs'));
    expect(container.querySelectorAll('thead th')).toHaveLength(7);
  });

  it('shows the focus deck instead of the table, and asks for a mode from the toggle', () => {
    const s = desk('needs');
    s.ui.needsMode = 'focus';
    const { container, onNeedsMode } = mount(s);
    expect(container.querySelector('[data-needs-focus]')).not.toBeNull();
    expect(screen.getByLabelText('Needs you item')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(onNeedsMode).toHaveBeenLastCalledWith('list');
  });

  it('gives way to the table empty state when the filter hides every row in focus', () => {
    const s = desk('needs');
    s.ui.needsMode = 'focus';
    const { container } = mount(s);
    fireEvent.change(screen.getByLabelText('Filter by title or id'), {
      target: { value: 'no such ticket anywhere' }
    });
    expect(container.querySelector('[data-needs-focus]')).toBeNull();
    expect(screen.getByText('No ticket matches the filter')).not.toBeNull();
  });

  it('asks for the focus deck from the list, and keeps the view on the active item', () => {
    const { container, onNeedsMode } = mount(desk('needs'));
    expect(container.querySelector('[data-needs-focus]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(onNeedsMode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Focus' }));
    expect(onNeedsMode).toHaveBeenLastCalledWith('focus');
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
