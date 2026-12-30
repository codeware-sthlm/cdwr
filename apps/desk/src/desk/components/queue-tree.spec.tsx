// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DataFailure } from '../../data';
import type { Issue } from '../../linear';
import type { ChatThreadRow } from '../../supabase';
import { model } from '../model';
import {
  type DeskState,
  type DoneList,
  NO_TREE_FILTER,
  type TreeFilter,
  createState
} from '../state';
import type { QueueGap, QueueTreeNode, SessionState } from '../types';
import { NOW, filled, gap, runs, view } from '../view/fixtures';
import type { Press } from '../view/needs-buttons';

import { stubDom } from './dom-stubs';
import { QueueTree } from './queue-tree';

beforeEach(() => stubDom());
afterEach(cleanup);

const node = (
  ticket: string,
  over: Partial<QueueTreeNode> = {}
): QueueTreeNode => ({
  ticket,
  title: `Tree ${ticket}`,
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

const ALL: TreeFilter = { ...NO_TREE_FILTER, finished: true };

/** The tab over `tree`; `prepare` adjusts the state (details, session, watches) first */
const mountWith = (
  tree: QueueTreeNode[],
  {
    onFilter = vi.fn(),
    onSelect = vi.fn(),
    filter = ALL,
    finishedOpen = {},
    onFinishedOpen = vi.fn(),
    onOpenAll = vi.fn(),
    open = {},
    onOpen = vi.fn(),
    selected = null,
    session = { state: 'none' },
    audit = [],
    review,
    done = null,
    doneError,
    onOlder = vi.fn(),
    onRetryDone = vi.fn(),
    threads = [],
    onPress = vi.fn(),
    prepare = () => undefined
  }: {
    threads?: ChatThreadRow[];
    onPress?: (press: Press) => void;
    done?: DoneList | null;
    doneError?: DataFailure;
    onOlder?: () => void;
    onRetryDone?: () => void;
    onFilter?: (filter: TreeFilter) => void;
    onSelect?: (id: string) => void;
    filter?: TreeFilter;
    finishedOpen?: Record<string, boolean>;
    onFinishedOpen?: (ticket: string, show: boolean) => void;
    onOpenAll?: (tickets: readonly string[], open: boolean) => void;
    open?: Record<string, boolean>;
    onOpen?: (ticket: string, open: boolean) => void;
    selected?: string | null;
    session?: SessionState;
    audit?: QueueGap[];
    review?: React.ReactNode;
    prepare?: (state: DeskState) => void;
  } = {}
): HTMLElement => {
  const state = filled();
  state.data.runs = runs(view({ tree, session, audit }));
  prepare(state);
  return render(
    <QueueTree
      m={model(state, NOW)}
      details={state.details}
      now={NOW}
      filter={filter}
      onFilter={onFilter}
      finishedOpen={finishedOpen}
      onFinishedOpen={onFinishedOpen}
      onOpenAll={onOpenAll}
      open={open}
      onOpen={onOpen}
      selected={selected}
      onSelect={onSelect}
      review={review}
      done={done}
      doneError={doneError}
      onOlder={onOlder}
      onRetryDone={onRetryDone}
      threads={threads}
      onPress={onPress}
    />
  ).container;
};

const mount = (tree: QueueTreeNode[]): HTMLElement => mountWith(tree);

const watching = (state: DeskState, over: Record<string, unknown> = {}) => {
  const base = state.data.runs;
  if (!base) return;
  state.data.runs = {
    ...base,
    watches: [
      {
        host: 'nuc',
        at: NOW.toISOString(),
        watch: {
          'COD-10': {
            pr: 42,
            state: 'open',
            unresolved: 0,
            threads: 0,
            conflicting: false,
            ci: 'SUCCESS',
            copilot: 'none',
            at: NOW.toISOString(),
            ...over
          }
        }
      }
    ]
  };
};

/** Copilot's review of PR 42, four minutes before NOW */
const copilotReviewed = (state: DeskState) => {
  state.data.githubEvents = [
    {
      pr: 42,
      subject: 'x',
      action: 'pull_request_review:copilot',
      updated_at: new Date(NOW.getTime() - 4 * 6e4).toISOString()
    } as never
  ];
};

const text = (el: Element | null): string => el?.textContent ?? '';

const row = (c: HTMLElement, id: string): HTMLElement =>
  c.querySelector(`#tree-row-${id}`) as HTMLElement;

/** The badge column of a row */
const badges = (c: HTMLElement, id: string): HTMLElement =>
  row(c, id).querySelector('[data-badges]') as HTMLElement;

const toggle = (c: HTMLElement, id: string) =>
  c.querySelector(
    `#tree-row-${id} button[aria-expanded]`
  ) as HTMLElement | null;

describe('QueueTree', () => {
  it('has no title and no back button of its own', () => {
    const c = mount([node('COD-10')]);
    expect(c.querySelector('h1')).toBeNull();
    expect(c.querySelector('button[data-back]')).toBeNull();
  });

  it('selects the ticket from a click on its row or its title', () => {
    const onSelect = vi.fn();
    const c = mountWith([node('COD-10', { children: [node('COD-11')] })], {
      onSelect
    });
    fireEvent.click(row(c, 'COD-10'));
    expect(onSelect).toHaveBeenLastCalledWith('COD-10');
    fireEvent.click(screen.getByText('Tree COD-11'));
    expect(onSelect).toHaveBeenLastCalledWith('COD-11');
  });

  it('marks the selected row', () => {
    const c = mountWith([node('COD-10'), node('COD-20')], {
      selected: 'COD-20'
    });
    expect(row(c, 'COD-20').getAttribute('aria-current')).toBe('true');
    expect(row(c, 'COD-10').hasAttribute('aria-current')).toBe(false);
  });

  it('nests the children of a root under it', () => {
    const c = mount([
      node('COD-10', {
        children: [node('COD-11'), node('COD-12', { state: 'unstarted' })]
      })
    ]);
    const root = c.querySelector(':scope ul > li') as HTMLElement;
    expect(text(root.querySelector('span.font-mono'))).toBe('COD-10');
    const kids = [...root.querySelectorAll(':scope > ul > li')];
    expect(kids.map((k) => text(k.querySelector('span.font-mono')))).toEqual([
      'COD-11',
      'COD-12'
    ]);
  });

  it('keeps chips and gaps out of the title and in the badge column', () => {
    const c = mount([
      node('COD-10', {
        label: 'agent:review',
        blockers: ['COD-9'],
        gaps: [{ kind: 'stale', candidate: false }]
      })
    ]);
    const title = row(c, 'COD-10').querySelector(
      'button[data-title]'
    ) as HTMLElement;
    expect(text(title)).toBe('Tree COD-10');
    expect(title.querySelector('[data-slot="badge"]')).toBeNull();
    const col = badges(c, 'COD-10');
    expect(text(col)).toContain('stale');
    expect(text(col)).toContain('blocked by COD-9');
    expect(text(col)).toContain('review');
    expect(text(col)).toContain('in progress');
  });

  it('wraps the badges under the title in a narrow list and keeps the fixed column in a wide one', () => {
    const c = mount([node('COD-10')]);
    const col = badges(c, 'COD-10').classList;
    // By the list's own width, so a pane open on a wide screen narrows it too
    // Below @4xl: a line of its own, indented past the chevron and the ticket
    expect(col).toContain('@max-4xl:basis-full');
    expect(col).toContain('@max-4xl:pl-32');
    // From @4xl up: the column that lines up across rows
    expect(col).toContain('@4xl:w-80');
    expect(col).toContain('@4xl:flex-none');
    expect(col).not.toContain('w-80');
    expect([...col].some((k) => /^(max-)?lg:/.test(k))).toBe(false);
  });

  it('indents each nesting level less in a narrow list', () => {
    const c = mount([node('COD-10', { children: [node('COD-11')] })]);
    const kids = c.querySelector(':scope ul > li > ul') as HTMLElement;
    expect(kids.classList).toContain('ml-4');
    expect(kids.classList).toContain('pl-2');
    expect(kids.classList).toContain('@max-2xl:ml-1');
    expect(kids.classList).toContain('@max-2xl:pl-1.5');
  });

  it('shows the state by its type name, and an unknown one raw', () => {
    const c = mount([
      node('COD-10', { state: 'unstarted' }),
      node('COD-20', { state: 'started' }),
      node('COD-30', { state: 'weird' }),
      node('COD-40', { state: 'completed' })
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('todo');
    expect(text(badges(c, 'COD-20'))).toContain('in progress');
    expect(text(badges(c, 'COD-30'))).toContain('weird');
    expect(text(badges(c, 'COD-40'))).toContain('done');
  });

  it('shows the pick position, or not queued for an open ticket without one', () => {
    const c = mount([
      node('COD-10', { position: 1 }),
      node('COD-20'),
      node('COD-30', { state: 'completed' })
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('#1');
    expect(text(badges(c, 'COD-20'))).toContain('not queued');
    expect(text(badges(c, 'COD-30'))).not.toContain('not queued');
  });

  it('shows waiting for an open agent ticket the queue waits on', () => {
    const c = mount([
      node('COD-10', { label: 'agent:review', waiting: true }),
      node('COD-20')
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('waiting');
    expect(text(badges(c, 'COD-20'))).toContain('not queued');
  });

  it('shows the agent label without its prefix, and needs-input as a warning', () => {
    const c = mount([
      node('COD-10', { label: 'agent:review' }),
      node('COD-20', { label: 'agent:needs-input' })
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('review');
    expect(text(badges(c, 'COD-10'))).not.toContain('agent:');
    expect(text(badges(c, 'COD-20'))).toContain('needs-input');
  });

  it('gives each row a focusable id', () => {
    const c = mount([node('COD-10', { children: [node('COD-11')] })]);
    const r = row(c, 'COD-11');
    expect(r.tagName).toBe('DIV');
    expect(r.tabIndex).toBe(-1);
    expect(text(r)).toContain('COD-11');
  });

  it('carries the audit’s fix as the title of a gap, real or candidate', () => {
    const c = mountWith(
      [
        node('COD-10', {
          gaps: [
            { kind: 'stale', candidate: false },
            { kind: 'untouched', candidate: true }
          ]
        })
      ],
      { audit: [gap('COD-10', 'stale'), gap('COD-99', 'untouched')] }
    );
    const g = (kind: string) =>
      c.querySelector(`[data-gap="${kind}"]`) as HTMLElement;
    expect(g('stale').getAttribute('title')).toBe(
      'The scheduler clears it on its next run; if it stays, remove it'
    );
    expect(g('untouched').hasAttribute('title')).toBe(false);
    expect(text(g('stale'))).toBe('stale');
    expect(text(g('untouched'))).toBe('untouched');
  });

  it('shows the PR and a gap', () => {
    const c = mount([
      node('COD-10', {
        pr: 42,
        gaps: [{ kind: 'label-on-closed', candidate: false }]
      })
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('#42');
    expect(text(badges(c, 'COD-10'))).toContain('label-on-closed');
  });

  it('falls back to the index title, and to none', () => {
    const c = mount([node('COD-1', { title: null })]);
    expect(text(c)).toContain('Title of COD-1');
    expect(text(mount([node('COD-404', { title: null })]))).not.toContain(
      'undefined'
    );
  });

  it('notes a root whose children were cut short', () => {
    expect(text(mount([node('COD-10', { truncated: true })]))).toContain(
      'more sub-issues than the query reads'
    );
    cleanup();
    expect(text(mount([node('COD-10')]))).not.toContain(
      'more sub-issues than the query reads'
    );
  });

  it('mutes a done or canceled child and not an open one', () => {
    const c = mount([
      node('COD-10', {
        children: [
          node('COD-11', { state: 'completed' }),
          node('COD-12', { state: 'canceled' }),
          node('COD-13', { state: 'started' })
        ]
      })
    ]);
    const muted = (id: string) => row(c, id).classList.contains('opacity-60');
    expect(muted('COD-11')).toBe(true);
    expect(muted('COD-12')).toBe(true);
    expect(muted('COD-13')).toBe(false);
    expect(muted('COD-10')).toBe(false);
  });

  it('says so with no tree, and always ends on the legend', () => {
    const state = createState();
    const c = render(
      <QueueTree
        m={model(state, NOW)}
        details={state.details}
        now={NOW}
        filter={ALL}
        onFilter={vi.fn()}
        finishedOpen={{}}
        onFinishedOpen={vi.fn()}
        onOpenAll={vi.fn()}
        open={{}}
        onOpen={vi.fn()}
        selected={null}
        onSelect={vi.fn()}
        threads={[]}
        onPress={vi.fn()}
      />
    ).container;
    expect(text(c)).toContain('No open ticket.');
    expect(text(c)).toContain('place in the queue');
    cleanup();
    expect(text(mount([node('COD-10')]))).toContain('place in the queue');
  });

  it('shows the chat icon on a row with a thread, which opens it without selecting the row', () => {
    const onPress = vi.fn();
    const onSelect = vi.fn();
    const c = mountWith([node('COD-10'), node('COD-20')], {
      onPress,
      onSelect,
      threads: [
        {
          id: 't1',
          title: 'Question about COD-10',
          status: 'open',
          labels: [],
          created_at: '2026-10-29T08:00:00Z',
          updated_at: '2026-10-29T08:00:00Z',
          reopened_at: null
        }
      ]
    });
    expect(c.querySelectorAll('[data-card-chat]')).toHaveLength(1);
    expect(
      row(c, 'COD-10').querySelector('[data-card-chat="COD-10"]')
    ).not.toBeNull();
    fireEvent.click(c.querySelector('[data-card-chat]') as HTMLElement);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 't1' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows the plan progress only for a ticket with a plan', () => {
    const c = mountWith([node('COD-10'), node('COD-20')], {
      prepare: (s) =>
        s.details.set('COD-10', {
          steps: 7,
          done: 3,
          next: null,
          idea: null,
          sentry: null,
          blockedBy: [],
          pr: null,
          prAt: null
        })
    });
    expect(text(c)).toContain('plan 3/7');
    expect(c.textContent?.match(/plan \d/g)).toHaveLength(1);
  });

  it('shows a live session on the ticket it holds, with its host', () => {
    const c = mountWith([node('COD-10'), node('COD-20')], {
      session: { state: 'alive', ticket: 'COD-10', id: 's1' },
      prepare: (s) => {
        s.data.sessions = [
          {
            id: 's1',
            host: 'mac',
            kind: 'attended',
            state: 'alive',
            detail: null,
            last_seen: NOW.toISOString(),
            ticket: null,
            started_at: null
          }
        ];
      }
    });
    expect(text(badges(c, 'COD-10'))).toContain('session · mac');
    expect(text(badges(c, 'COD-20'))).not.toContain('session');
  });

  it('shows a session that waits, and none for another ticket or an ended one', () => {
    const waits = mountWith([node('COD-10')], {
      session: { state: 'waiting', ticket: 'COD-10' }
    });
    expect(text(badges(waits, 'COD-10'))).toContain('session');
    cleanup();
    const other = mountWith([node('COD-10')], {
      session: { state: 'alive', ticket: 'COD-99' }
    });
    expect(text(badges(other, 'COD-10'))).not.toContain('session');
    cleanup();
    const ended = mountWith([node('COD-10')], {
      session: { state: 'ended', ticket: 'COD-10' }
    });
    expect(text(badges(ended, 'COD-10'))).not.toContain('session');
  });

  it("shows the Queue Board's pill, with the merge blocker as its tooltip", () => {
    const c = mountWith([node('COD-10', { pr: 42 })], {
      prepare: (s) => {
        watching(s, { ci: 'PENDING', copilot: 'reviewed', threads: 4 });
        copilotReviewed(s);
      }
    });
    const pill = badges(c, 'COD-10').querySelector(
      '[data-pr-pill] [data-slot="badge"]'
    );
    expect(pill?.textContent).toBe('Copilot reviewed — your turn');
    expect(pill?.className).toContain('text-warn-text');
    expect(pill?.getAttribute('title')).toMatch(/^merge blocker: checks/);
    expect(
      badges(c, 'COD-10').querySelector('[data-pr-pill] time')?.textContent
    ).toBe('4 m ago');
  });

  it.each([
    ['conflicts', { conflicting: true }, 'conflicts with main'],
    ['failing checks', { ci: 'FAILURE' }, 'checks failure'],
    ['open threads', { threads: 2 }, '2 unresolved threads']
  ])(
    'puts a blocking watch in the tooltip, not a badge: %s',
    (_name, over, words) => {
      const c = mountWith([node('COD-10', { pr: 42 })], {
        prepare: (s) => {
          watching(s, over);
          copilotReviewed(s);
        }
      });
      const b = badges(c, 'COD-10');
      expect(text(b)).not.toContain(words);
      expect(text(b)).not.toContain('mergeable');
      expect(
        b
          .querySelector('[data-pr-pill] [data-slot="badge"]')
          ?.getAttribute('title')
      ).toBe(`merge blocker: ${words}`);
    }
  );

  it('shows mergeable when the watch has nothing blocking', () => {
    const c = mountWith([node('COD-10', { pr: 42 })], {
      prepare: (s) => watching(s)
    });
    expect(text(badges(c, 'COD-10'))).toContain('mergeable');
  });

  it('shows no pill before GitHub reported the PR, and keeps the blocker on its number', () => {
    const c = mountWith([node('COD-10', { pr: 42 })], {
      prepare: (s) => watching(s, { conflicting: true })
    });
    const b = badges(c, 'COD-10');
    expect(b.querySelector('[data-pr-pill]')).toBeNull();
    expect(b.querySelector('[title^="merge blocker"]')?.textContent).toBe(
      '#42'
    );
  });

  it('keeps the blocker as a badge when the row has no PR to carry it', () => {
    const c = mountWith([node('COD-10')], {
      prepare: (s) => watching(s, { conflicting: true })
    });
    expect(text(badges(c, 'COD-10'))).toContain('conflicts with main');
  });

  it('shows no watch for a ticket without one, or for another PR', () => {
    const none = mountWith([node('COD-20', { pr: 42 })], {
      prepare: (s) => watching(s)
    });
    expect(text(badges(none, 'COD-20'))).not.toContain('mergeable');
    cleanup();
    const other = mountWith([node('COD-10', { pr: 43 })], {
      prepare: (s) => watching(s)
    });
    expect(text(badges(other, 'COD-10'))).not.toContain('mergeable');
  });

  it('shows Show as one single choice and calls back on a press', () => {
    const onFilter = vi.fn();
    const c = mountWith([node('COD-10')], {
      onFilter,
      filter: { show: 'open', finished: true }
    });
    const group = c.querySelector('[data-slot="toggle-group"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('Show');
    const item = (show: string) =>
      c.querySelector(`[data-filter="${show}"]`) as HTMLElement;
    expect(item('open').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item('gaps'));
    expect(onFilter).toHaveBeenLastCalledWith({ show: 'gaps', finished: true });
    fireEvent.click(item('unqueued'));
    expect(onFilter).toHaveBeenLastCalledWith({
      show: 'unqueued',
      finished: true
    });
    fireEvent.click(item('active'));
    expect(onFilter).toHaveBeenLastCalledWith({
      show: 'active',
      finished: true
    });
    // Pressing the active one again keeps it
    onFilter.mockClear();
    fireEvent.click(item('open'));
    expect(onFilter).not.toHaveBeenCalled();
  });

  it('counts the roots each show lists', () => {
    const c = mountWith(
      [
        node('COD-10', { gaps: [{ kind: 'stale', candidate: false }] }),
        node('COD-20', { position: 1 })
      ],
      { filter: NO_TREE_FILTER }
    );
    const n = (show: string) =>
      text(c.querySelector(`[data-filter="${show}"]`));
    expect(n('open')).toBe('Open2');
    expect(n('gaps')).toBe('Gaps1');
    expect(n('unqueued')).toBe('Not queued1');
    expect(n('active')).toBe('Active2');
  });

  it('lists only the active roots under Active, counting the live session', () => {
    const tree = [
      node('COD-10', { state: 'started' }),
      node('COD-20', { state: 'unstarted' }),
      node('COD-30', { state: 'unstarted' }),
      node('COD-40', { state: 'backlog', waiting: true }),
      node('COD-50', { state: 'unstarted', position: 1 })
    ];
    const c = mountWith(tree, {
      filter: { show: 'active', finished: false },
      session: { state: 'alive', ticket: 'COD-30', id: 's1' }
    });
    expect(text(c.querySelector('[data-filter="active"]'))).toBe('Active4');
    expect(c.querySelector('#tree-row-COD-10')).not.toBeNull();
    expect(c.querySelector('#tree-row-COD-20')).toBeNull();
    expect(c.querySelector('#tree-row-COD-30')).not.toBeNull();
    expect(c.querySelector('#tree-row-COD-40')).not.toBeNull();
    expect(c.querySelector('#tree-row-COD-50')).not.toBeNull();
  });

  it('toggles finished from the switch and says how many rows it hides', () => {
    const onFilter = vi.fn();
    const tree = [node('COD-10', { state: 'completed' }), node('COD-20')];
    const off = mountWith(tree, { onFilter, filter: NO_TREE_FILTER });
    const sw = off.querySelector('[data-filter="finished"]') as HTMLElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(text(off)).toContain('Show finished');
    expect(text(off)).toContain('(1 hidden)');
    fireEvent.click(sw);
    expect(onFilter).toHaveBeenLastCalledWith({ show: 'open', finished: true });
    cleanup();
    const on = mountWith(tree, { filter: ALL });
    expect(
      on.querySelector('[data-filter="finished"]')?.getAttribute('aria-checked')
    ).toBe('true');
    expect(text(on)).toContain('(1 shown)');
  });

  it('folds a finished sub-tree into one line that shows it on a click', () => {
    const onFinishedOpen = vi.fn();
    const tree = [
      node('COD-10', {
        children: [
          node('COD-11'),
          node('COD-12', {
            state: 'completed',
            children: [node('COD-13', { state: 'completed' })]
          })
        ]
      })
    ];
    const c = mountWith(tree, { filter: NO_TREE_FILTER, onFinishedOpen });
    expect(c.querySelector('#tree-row-COD-12')).toBeNull();
    const more = c.querySelector('[data-finished-more]') as HTMLElement;
    expect(text(more)).toBe('⋯ 1 finished sub-issue');
    fireEvent.click(more);
    expect(onFinishedOpen).toHaveBeenLastCalledWith('COD-10', true);
  });

  it('counts the folded direct children, not their descendants', () => {
    const closed = (id: string) => node(id, { state: 'completed' });
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11'),
            { ...closed('COD-12'), children: [closed('COD-13')] },
            closed('COD-14')
          ]
        })
      ],
      { filter: NO_TREE_FILTER }
    );
    expect(text(c.querySelector('[data-finished-more]'))).toBe(
      '⋯ 2 finished sub-issues'
    );
  });

  it('never folds the live ticket, even when it is a finished branch', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [node('COD-11'), node('COD-12', { state: 'completed' })]
        })
      ],
      {
        filter: NO_TREE_FILTER,
        session: { state: 'alive', ticket: 'COD-12', id: 's1' }
      }
    );
    expect(c.querySelector('#tree-row-COD-12')).not.toBeNull();
    expect(c.querySelector('[data-finished-more]')).toBeNull();
  });

  it('never folds a finished branch on the path to the live ticket', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11'),
            node('COD-12', {
              state: 'completed',
              children: [node('COD-13', { state: 'completed' })]
            })
          ]
        })
      ],
      {
        filter: NO_TREE_FILTER,
        session: { state: 'waiting', ticket: 'COD-13' }
      }
    );
    expect(c.querySelector('#tree-row-COD-12')).not.toBeNull();
    expect(c.querySelector('#tree-row-COD-13')).not.toBeNull();
  });

  it('words one folded row in the singular', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [node('COD-11'), node('COD-12', { state: 'completed' })]
        })
      ],
      { filter: NO_TREE_FILTER }
    );
    expect(text(c.querySelector('[data-finished-more]'))).toBe(
      '⋯ 1 finished sub-issue'
    );
  });

  it('shows the folded branches of a parent the viewer opened, with Hide finished', () => {
    const onFinishedOpen = vi.fn();
    const c = mountWith(
      [
        node('COD-10', {
          children: [node('COD-11'), node('COD-12', { state: 'completed' })]
        })
      ],
      {
        filter: NO_TREE_FILTER,
        finishedOpen: { 'COD-10': true },
        onFinishedOpen
      }
    );
    expect(c.querySelector('#tree-row-COD-12')).not.toBeNull();
    expect(c.querySelector('[data-finished-more]')).toBeNull();
    fireEvent.click(c.querySelector('[data-finished-less]') as HTMLElement);
    expect(onFinishedOpen).toHaveBeenLastCalledWith('COD-10', false);
  });

  it('has no Hide finished when the switch shows everything', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [node('COD-11'), node('COD-12', { state: 'completed' })]
        })
      ],
      { filter: ALL, finishedOpen: { 'COD-10': true } }
    );
    expect(c.querySelector('[data-finished-less]')).toBeNull();
  });

  it('keeps a finished branch with a blocker or a gap in the list', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11'),
            node('COD-12', { state: 'completed', blockers: ['COD-9'] }),
            node('COD-13', {
              state: 'completed',
              gaps: [{ kind: 'stale', candidate: false }]
            })
          ]
        })
      ],
      { filter: NO_TREE_FILTER }
    );
    expect(c.querySelector('#tree-row-COD-12')).not.toBeNull();
    expect(c.querySelector('#tree-row-COD-13')).not.toBeNull();
    expect(c.querySelector('[data-finished-more]')).toBeNull();
  });

  it('shows how many direct sub-issues are done on every parent', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11', { state: 'completed' }),
            node('COD-12', {
              children: [node('COD-13', { state: 'completed' })]
            }),
            node('COD-14')
          ]
        })
      ],
      { open: { 'COD-10': true } }
    );
    expect(text(badges(c, 'COD-10'))).toContain('1/3 done');
    expect(text(badges(c, 'COD-12'))).toContain('1/1 done');
    expect(text(badges(c, 'COD-11'))).not.toMatch(/\d+\/\d+ done/);
  });

  it('marks a truncated parent’s progress with a plus', () => {
    const c = mountWith([
      node('COD-10', {
        truncated: true,
        children: [node('COD-11', { state: 'completed' }), node('COD-12')]
      })
    ]);
    expect(text(badges(c, 'COD-10'))).toContain('1/2+ done');
  });

  it('opens or closes every parent in the list from Expand all and Collapse all', () => {
    const onOpenAll = vi.fn();
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11', { children: [node('COD-12')] }),
            node('COD-13')
          ]
        }),
        node('COD-20')
      ],
      { onOpenAll }
    );
    fireEvent.click(c.querySelector('[data-expand-all]') as HTMLElement);
    expect(onOpenAll).toHaveBeenLastCalledWith(['COD-10', 'COD-11'], true);
    fireEvent.click(c.querySelector('[data-collapse-all]') as HTMLElement);
    expect(onOpenAll).toHaveBeenLastCalledWith(['COD-10', 'COD-11'], false);
  });

  it('keeps the path to the live session open whatever the viewer chose', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [node('COD-11', { children: [node('COD-12')] })]
        })
      ],
      {
        open: { 'COD-10': false, 'COD-11': false },
        session: { state: 'waiting', ticket: 'COD-12' }
      }
    );
    expect(c.querySelector('#tree-row-COD-12')).not.toBeNull();
    expect(toggle(c, 'COD-10')?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle(c, 'COD-11')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('disables the chevron of a forced node and leaves it out of Expand all and Collapse all', () => {
    const onOpen = vi.fn();
    const onOpenAll = vi.fn();
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11', { children: [node('COD-12')] }),
            node('COD-13', { children: [node('COD-14')] })
          ]
        })
      ],
      {
        onOpen,
        onOpenAll,
        session: { state: 'alive', ticket: 'COD-12', id: 's1' }
      }
    );
    const forced = toggle(c, 'COD-11') as HTMLButtonElement;
    const note = 'COD-11 sub-issues stay open: the live session is under it';
    expect(forced.disabled).toBe(true);
    expect(forced.getAttribute('aria-label')).toBe(note);
    expect(forced.getAttribute('title')).toBe(note);
    fireEvent.click(forced);
    expect(onOpen).not.toHaveBeenCalled();
    const free = toggle(c, 'COD-13') as HTMLButtonElement;
    expect(free.disabled).toBe(false);
    expect(free.getAttribute('aria-label')).toBe('Collapse COD-13 sub-issues');
    fireEvent.click(c.querySelector('[data-expand-all]') as HTMLElement);
    expect(onOpenAll).toHaveBeenLastCalledWith(['COD-13'], true);
    fireEvent.click(c.querySelector('[data-collapse-all]') as HTMLElement);
    expect(onOpenAll).toHaveBeenLastCalledWith(['COD-13'], false);
  });

  it('shows the legend as one line of badges', () => {
    const t = text(mount([node('COD-10')]));
    for (const words of [
      'gap',
      'candidate',
      'blocked by',
      '3/5 done',
      'session'
    ])
      expect(t).toContain(words);
  });

  it('collapses a finished root by default and expands an open one', () => {
    const c = mount([
      node('COD-10', {
        state: 'completed',
        children: [node('COD-11', { state: 'completed' })]
      }),
      node('COD-20', { children: [node('COD-21')] })
    ]);
    expect(toggle(c, 'COD-10')?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle(c, 'COD-20')?.getAttribute('aria-expanded')).toBe('true');
    // A closed root's children are not drawn
    expect(c.querySelector('#tree-row-COD-11')).toBeNull();
    expect(c.querySelector('#tree-row-COD-21')).not.toBeNull();
  });

  it('takes the viewer’s choice over the default, and reports a toggle', () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    const c = mountWith(
      [
        node('COD-10', {
          state: 'completed',
          children: [node('COD-11', { state: 'completed' })]
        }),
        node('COD-20', { children: [node('COD-21')] })
      ],
      { open: { 'COD-10': true, 'COD-20': false }, onOpen, onSelect }
    );
    expect(toggle(c, 'COD-10')?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle(c, 'COD-20')?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle(c, 'COD-20') as HTMLElement);
    expect(onOpen).toHaveBeenLastCalledWith('COD-20', true);
    fireEvent.click(toggle(c, 'COD-10') as HTMLElement);
    expect(onOpen).toHaveBeenLastCalledWith('COD-10', false);
    // The chevron does not select the row
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('has no toggle on a root without children', () => {
    expect(
      mount([node('COD-10')]).querySelector('button[aria-expanded]')
    ).toBeNull();
  });

  it('summarises a collapsed root: the child count and its worst gap', () => {
    const c = mountWith(
      [
        node('COD-10', {
          children: [
            node('COD-11', { gaps: [{ kind: 'untouched', candidate: true }] }),
            node('COD-12', { gaps: [{ kind: 'stale', candidate: false }] })
          ]
        })
      ],
      { open: { 'COD-10': false } }
    );
    const col = badges(c, 'COD-10');
    expect(text(col)).toContain('0/2 done');
    expect(text(col)).toContain('stale');
    expect(text(col)).not.toContain('untouched');
  });

  it('draws a candidate gap and a real one as separate badges', () => {
    const c = mount([
      node('COD-10', {
        gaps: [
          { kind: 'untouched', candidate: true },
          { kind: 'stale', candidate: false }
        ]
      })
    ]);
    const gaps = [...c.querySelectorAll('[data-gap]')];
    expect(gaps.map(text)).toEqual(['untouched', 'stale']);
  });

  it('draws no badge for a gap a dismissal names, and the Gaps filter drops its root', () => {
    const gapped = (filter: TreeFilter) =>
      mountWith(
        [
          node('COD-10', { gaps: [{ kind: 'stale', candidate: false }] }),
          node('COD-11', { gaps: [{ kind: 'untouched', candidate: false }] })
        ],
        {
          filter,
          prepare: (state) => {
            state.data.gapDismissals = [
              {
                gap_id: 'COD-10:stale',
                at: NOW.toISOString(),
                actor: 'desk',
                note: null
              }
            ];
          }
        }
      );
    const c = gapped(ALL);
    expect(c.querySelectorAll('[data-gap="stale"]')).toHaveLength(0);
    expect(c.querySelectorAll('[data-gap="untouched"]')).toHaveLength(1);
    cleanup();
    const onlyGaps = gapped({ show: 'gaps', finished: false });
    expect(onlyGaps.querySelector('#tree-row-COD-10')).toBeNull();
    expect(onlyGaps.querySelector('#tree-row-COD-11')).not.toBeNull();
  });

  it('lists the roots the filter keeps and says so when it keeps none', () => {
    const done = node('COD-10', { state: 'completed' });
    const none = mountWith([done], { filter: NO_TREE_FILTER });
    expect(none.querySelector('#tree-row-COD-10')).toBeNull();
    expect(text(none)).toContain('No ticket matches the filter.');
    expect(text(none)).toContain('place in the queue');
    cleanup();
    expect(
      mountWith([done], { filter: ALL }).querySelector('#tree-row-COD-10')
    ).not.toBeNull();
  });

  it('hosts the review panel above the list', () => {
    const c = mountWith([node('COD-10')], { review: <p>the review</p> });
    expect(text(c)).toContain('the review');
    expect(mount([node('COD-10')]).textContent).not.toContain('the review');
  });

  describe('Done', () => {
    const DONE: TreeFilter = { show: 'done', finished: false };
    const issue = (id: string, completedAt: string | null): Issue => ({
      id,
      title: `Finished ${id}`,
      priority: { value: 2 },
      status: 'Done',
      statusType: 'completed',
      labels: [],
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      url: `https://linear.app/${id}`,
      completedAt,
      canceledAt: null,
      prReady: false
    });
    const list = (over: Partial<DoneList> = {}): DoneList => ({
      windows: 1,
      loading: false,
      issues: [
        issue('COD-1', '2026-10-05T09:00:00.000Z'),
        issue('COD-2', '2026-10-20T09:00:00.000Z'),
        issue('COD-3', '2026-10-12T09:00:00.000Z')
      ],
      ...over
    });
    const mountDone = (over: Parameters<typeof mountWith>[1] = {}) =>
      mountWith([node('COD-10')], { filter: DONE, done: list(), ...over });
    const ids = (c: HTMLElement) =>
      [...c.querySelectorAll('[data-ticket]')].map((r) =>
        r.getAttribute('data-ticket')
      );

    it('lists the Done tickets newest first with the day they finished', () => {
      const c = mountDone();
      expect(ids(c)).toEqual(['COD-2', 'COD-3', 'COD-1']);
      expect(text(row(c, 'COD-2'))).toContain('COD-2');
      expect(text(row(c, 'COD-2'))).toContain('Finished COD-2');
      expect(text(row(c, 'COD-2'))).toContain('2026');
      expect(text(row(c, 'COD-2').querySelector('[data-finished]'))).toBe(
        new Date('2026-10-20T09:00:00.000Z').toLocaleDateString([], {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        })
      );
      expect(c.querySelector('#tree-row-COD-10')).toBeNull();
    });

    it('counts the rows once loaded and shows no count before', () => {
      const count = (c: HTMLElement) =>
        text(c.querySelector('[data-filter="done"]'));
      expect(count(mountDone())).toBe('Done3');
      cleanup();
      expect(count(mountDone({ done: null }))).toBe('Done');
      cleanup();
      expect(
        count(mountDone({ done: list({ issues: null, loading: true }) }))
      ).toBe('Done');
    });

    it('has no finished switch, expand buttons or legend', () => {
      const c = mountDone();
      expect(c.querySelector('[data-filter="finished"]')).toBeNull();
      expect(c.querySelector('[data-expand-all]')).toBeNull();
      expect(c.querySelector('[data-collapse-all]')).toBeNull();
      expect(c.querySelector('[aria-label="Legend"]')).toBeNull();
    });

    it('opens the pane from a click, Enter or Space and marks the selected row', () => {
      const onSelect = vi.fn();
      const c = mountDone({ onSelect, selected: 'COD-3' });
      fireEvent.click(row(c, 'COD-1'));
      fireEvent.keyDown(row(c, 'COD-2'), { key: 'Enter' });
      fireEvent.keyDown(row(c, 'COD-3'), { key: ' ' });
      expect(onSelect.mock.calls).toEqual([['COD-1'], ['COD-2'], ['COD-3']]);
      expect(row(c, 'COD-3').getAttribute('aria-current')).toBe('true');
      expect(row(c, 'COD-1').getAttribute('aria-current')).toBeNull();
      expect(row(c, 'COD-1').tabIndex).toBe(0);
    });

    it('reads one window further back from Show older, and waits while loading', () => {
      const onOlder = vi.fn();
      const c = mountDone({ onOlder, done: list({ windows: 2 }) });
      const older = c.querySelector('[data-show-older]') as HTMLButtonElement;
      expect(text(older)).toBe('Show older than 180 days');
      fireEvent.click(older);
      expect(onOlder).toHaveBeenCalledTimes(1);
      cleanup();
      const waiting = vi.fn();
      const busy = mountDone({
        onOlder: waiting,
        done: list({ loading: true })
      });
      const pressed = busy.querySelector('[data-show-older]') as HTMLElement;
      // Not disabled, so it keeps focus; a press while it reads does nothing
      expect(pressed.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(pressed);
      expect(waiting).not.toHaveBeenCalled();
      expect(ids(busy)).toHaveLength(3);
    });

    it('says it is loading before the first read arrives', () => {
      const c = mountDone({ done: list({ issues: null, loading: true }) });
      expect(text(c)).toContain('Loading finished tickets…');
      expect(ids(c)).toEqual([]);
    });

    it('shows the error with a Retry that reads the same windows again', () => {
      const onRetryDone = vi.fn();
      const c = mountDone({
        done: list({ issues: null }),
        doneError: { code: 'bad_response', message: 'Linear is down' },
        onRetryDone
      });
      expect(text(c.querySelector('[data-done-error]'))).toBe('Linear is down');
      expect(text(c)).not.toContain('Loading finished tickets…');
      fireEvent.click(c.querySelector('[data-done-retry]') as HTMLElement);
      expect(onRetryDone).toHaveBeenCalledTimes(1);
    });

    it('says so when no ticket finished in the window', () => {
      const c = mountDone({ done: list({ issues: [], windows: 2 }) });
      expect(text(c)).toContain('No ticket finished in the last 180 days');
    });
  });
});
