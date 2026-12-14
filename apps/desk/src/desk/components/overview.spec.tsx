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
import { type DeskState } from '../state';
import { NOW, down, filled } from '../view/fixtures';
import { type NeedsRow, inMotion, needsRows } from '../view/overview';

import { stubDom } from './dom-stubs';
import { Overview, type OverviewActions } from './overview';

beforeEach(() => stubDom());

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
  onPress: vi.fn(),
  onSnoozed: vi.fn(),
  onSeeProblems: vi.fn(),
  onCopy: vi.fn(),
  onTicket: vi.fn()
});

const mount = (
  s: DeskState = filled(),
  a = actions(),
  p = platform(),
  now = NOW,
  rows?: NeedsRow[]
) => {
  const m = model(s, now);
  const utils = render(
    <Overview
      m={m}
      state={s}
      now={now}
      platform={p}
      tenants={tenantsView(s.data.tenants, now)}
      motions={inMotion(m, s.data.githubEvents, s.data.deployRuns, now)}
      needs={rows ?? (m.runs ? needsRows(m, s.details, now) : [])}
      actions={a}
    />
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

describe('Overview', () => {
  it('draws the four widgets in vital order, unknown while no tenants have arrived', () => {
    const { container } = mount();
    const cards = widgets(container);
    expect(cards.map((c) => c.dataset.widget)).toEqual([
      'sites',
      'database',
      'sentry',
      'agent'
    ]);
    expect(cards[0].dataset.tone).toBe('unknown');
    expect(within(cards[0]).getByText('No data')).toBeTruthy();
    expect(cards[3].dataset.tone).not.toBe('unknown');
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

  it('draws the problems between the widgets and the rows', () => {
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

describe('Overview Needs you', () => {
  const rows = (c: HTMLElement) => [
    ...c.querySelectorAll<HTMLElement>('[data-kind]')
  ];

  it('lists what waits, with the kind, the ticket and its buttons', () => {
    const { container } = mount();
    const list = rows(container);
    expect(list.map((r) => r.dataset.kind)).toEqual(
      ['review', 'hand-offs', 'plan', 'label', 'idea'].filter((k) =>
        list.some((r) => r.dataset.kind === k)
      )
    );
    const review = list.find((r) => r.dataset.kind === 'review') as HTMLElement;
    expect(within(review).getByText('Review')).toBeTruthy();
    expect(within(review).getByText('COD-3')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Needs you' })).toBeTruthy();
  });

  it('counts what waits in the header', () => {
    const { container } = mount();
    const card = container.querySelector(
      '[aria-label="Needs you"]'
    ) as HTMLElement;
    expect(within(card).getByText(/^\d+$/).textContent).toBe(
      String(
        rows(container).filter((r) => r.dataset.kind !== 'approved').length
      )
    );
  });

  it('hands a button press to the page', () => {
    const { container, a } = mount();
    const plan = rows(container).find(
      (r) => r.dataset.kind === 'plan'
    ) as HTMLElement;
    fireEvent.click(within(plan).getByRole('button', { name: 'Approve' }));
    expect(a.onPress).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'url' })
    );
    const idea = rows(container).find(
      (r) => r.dataset.kind === 'idea'
    ) as HTMLElement;
    fireEvent.click(menuItem(idea, 'Discard'));
    expect(a.onPress).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'url' })
    );
  });

  it('gives every row with more actions a ⋯ menu beside its one button', () => {
    const { container } = mount();
    // The snoozed fold's rows have only Wake, and no menu slot
    const all = rows(container).filter((r) => !r.dataset.snoozed);
    expect(all.length).toBeGreaterThan(0);
    for (const row of all) {
      expect(row.querySelectorAll('[data-press]')).toHaveLength(1);
      expect(
        row.querySelectorAll('[data-more], [data-menu-slot]')
      ).toHaveLength(1);
    }
    expect(
      all.filter((r) => r.querySelector('[data-more]')).length
    ).toBeGreaterThan(0);
  });

  it('draws no ⋯ for a row with nothing behind it, and keeps its slot empty', () => {
    const s = filled();
    const m = model(s, NOW);
    const [first] = needsRows(m, new Map(), NOW);
    const bare: NeedsRow = {
      ...first,
      kind: 'gap',
      pr: null,
      secondary: null,
      snooze: null,
      action: { kind: 'open', label: 'Open', target: 'https://x.test/' }
    };
    const { container } = mount(s, actions(), platform(), NOW, [bare]);
    const row = container.querySelector('[data-kind="gap"]') as HTMLElement;
    expect(row.querySelector('[data-more]')).toBeNull();
    expect(row.querySelectorAll('[data-press]')).toHaveLength(1);
    const slot = row.querySelector('[data-menu-slot]');
    expect(slot?.getAttribute('aria-hidden')).toBe('true');
    expect(slot?.className).toContain('size-7');
  });

  it('shows the note of a refused snooze under the row', () => {
    const s = filled();
    s.controls.snoozeNotes.set('COD-4', 'refused: gone');
    const { container } = mount(s);
    const plan = container.querySelector('[data-kind="plan"]') as HTMLElement;
    expect(within(plan).getByRole('status').textContent).toBe('refused: gone');
  });

  it('says nothing waits on you with an empty state', () => {
    const s = filled();
    s.data.runs = null;
    const loading = mount(s);
    expect(loading.container.textContent).toContain('Loading…');
    cleanup();
    const empty = filled();
    if (empty.data.runs)
      empty.data.runs = {
        ...empty.data.runs,
        qv: empty.data.runs.qv && {
          ...empty.data.runs.qv,
          table: { before: [], label: [], after: [] },
          held: { tickets: [], free: [] },
          parked: []
        }
      };
    empty.data.ideas = [];
    empty.data.buckets.clear();
    const { container } = mount(empty);
    expect(container.textContent).toContain('Nothing waits on you');
  });
});

describe('Overview Activity', () => {
  it('lists the latest activity with who did it, and links to the page', () => {
    const { container, a } = mount();
    const card = container.querySelector(
      '[aria-label="Activity"]'
    ) as HTMLElement;
    expect(
      within(card).getByRole('heading', { name: 'Activity' })
    ).toBeTruthy();
    expect(card.querySelectorAll('time').length).toBeGreaterThan(0);
    fireEvent.click(within(card).getByRole('button', { name: 'All →' }));
    expect(a.onPage).toHaveBeenCalledWith('activity');
  });

  it('says it is loading before the feed arrives', () => {
    const s = filled();
    s.data.activity = null;
    const { container } = mount(s);
    const card = container.querySelector(
      '[aria-label="Activity"]'
    ) as HTMLElement;
    expect(card.textContent).toContain('Loading…');
  });
});
