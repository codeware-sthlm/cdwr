// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DISMISS_DAYS } from '../constants';
import type { RefineFilter } from '../state';
import {
  NOW,
  REFINE_ACCEPTED,
  REFINE_APPLIED,
  REFINE_DISMISSED,
  REFINE_OPEN,
  REFINE_REFUSED,
  issue,
  refineDismissals,
  refineProposal,
  refinement
} from '../view/fixtures';
import type { Press } from '../view/needs-buttons';
import {
  CAP_TOTAL,
  type RefineStatuses,
  refineRow,
  refinementView
} from '../view/refinement';

import { stubDom } from './dom-stubs';
import { MoreMenu } from './more-menu';
import {
  type RefinementActions,
  RefinementPage,
  RefinementPane
} from './refinement';

beforeEach(() => stubDom());
afterEach(cleanup);

const ALL: RefineFilter = { proposalsOnly: false, project: 'all' };

const IN_PROGRESS = issue('COD-1', {
  status: 'In Progress',
  statusType: 'started'
});

/** The statuses the way `issueIndex` gives them: by ticket */
const statusesOf = (...issues: (typeof IN_PROGRESS)[]): RefineStatuses =>
  new Map(issues.map((i) => [i.id, i]));

const NO_STATUSES: RefineStatuses = new Map();

const STATUSES = statusesOf(IN_PROGRESS);

const WITH_CLOSED = statusesOf(
  IN_PROGRESS,
  issue('COD-2', { status: 'Done', statusType: 'completed' })
);

const view = (filter: RefineFilter = ALL, statuses = STATUSES) =>
  refinementView(refinement(), refineDismissals(), filter, NOW, statuses);

const ASK: Press = { kind: 'ask', text: 'About COD-1' };

/** The props the page passes a pane for the ticket's own actions and Ask */
const EXTRAS = {
  buttons: null,
  menu: null,
  pr: null,
  ask: ASK,
  onPress: vi.fn()
} satisfies Partial<Parameters<typeof RefinementPane>[0]>;

const mountPage = (
  v: ReturnType<typeof view>,
  over: Partial<Parameters<typeof RefinementPage>[0]> = {}
) => {
  const onSelect = vi.fn();
  const onFilter = vi.fn();
  const { container } = render(
    <RefinementPage
      view={v}
      now={NOW}
      filter={ALL}
      onFilter={onFilter}
      selected={null}
      onSelect={onSelect}
      pane={null}
      {...over}
    />
  );
  return { container, onSelect, onFilter };
};

describe('RefinementPage', () => {
  it('shows Loading… before the data loads', () => {
    const { container } = mountPage(null);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'Loading…'
    );
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows an empty state when nothing is indexed', () => {
    const { container } = mountPage(
      refinementView(
        { latest: null, index: [], accepts: [] },
        [],
        ALL,
        NOW,
        NO_STATUSES
      )
    );
    expect(container.textContent).toContain('No refinement yet');
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows the last run, the tickets read and the proposals', () => {
    const { container } = mountPage(view());
    const text = (run: string) =>
      container.querySelector(`[data-run="${run}"]`)?.textContent;
    expect(text('at')).toContain('Last run');
    expect(text('read')).toBe('4 tickets read');
    expect(text('proposals')).toBe('4 of 6 proposals open');
  });

  it('says the proposals are all answered once none is open', () => {
    const data = refinement();
    data.latest = data.latest && {
      ...data.latest,
      proposals: [REFINE_APPLIED, REFINE_DISMISSED]
    };
    const { container } = mountPage(
      refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES)
    );
    expect(container.querySelector('[data-run="proposals"]')?.textContent).toBe(
      '2 proposals, all answered'
    );
  });

  it('says there are no proposals when the run made none', () => {
    const data = refinement();
    data.latest = data.latest && { ...data.latest, proposals: [] };
    const { container } = mountPage(
      refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES)
    );
    expect(container.querySelector('[data-run="proposals"]')?.textContent).toBe(
      'No proposals'
    );
  });

  it("shows where each row's proposals stand: open, the state that matters most, or nothing", () => {
    const proposals = (state: string | null) => {
      const data = refinement();
      if (state !== null)
        data.accepts = data.accepts.map((a) =>
          a.finding_id === REFINE_REFUSED.id ? { ...a, state, note: null } : a
        );
      const { container } = mountPage(
        refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES)
      );
      const cell = (ticket: string) =>
        container.querySelector(`[data-proposals="${ticket}"]`)?.textContent;
      const texts = ['COD-1', 'COD-2', 'COD-4', 'COD-5'].map(cell);
      cleanup();
      return texts;
    };
    expect(proposals(null)).toEqual(['2 open', '1 open', 'dismissed', '']);
    // A draft waits for his yes on the ticket, before the applied cancel beside it
    expect(proposals('drafted')[1]).toBe('draft posted');
    expect(proposals('applied')[1]).toBe('applied');
  });

  it('draws a ranked row per ticket with its score, change and a bar per part', () => {
    const { container } = mountPage(view());
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.id)).toEqual([
      'refine-row-COD-1',
      'refine-row-COD-2',
      'refine-row-COD-3',
      'refine-row-COD-4',
      'refine-row-COD-5'
    ]);
    const cell = (n: number, name: string) =>
      rows[n]?.querySelector(`.${name}`)?.textContent;
    expect(cell(0, 'rank')).toBe('1');
    expect(cell(0, 'score')).toBe('80');
    expect([0, 1, 2, 3].map((n) => cell(n, 'change'))).toEqual([
      '▲ 10',
      '0',
      'new',
      '▼ 15'
    ]);
    expect(
      [...(rows[0]?.querySelectorAll('[role="progressbar"]') ?? [])].map((p) =>
        p.getAttribute('aria-label')
      )
    ).toEqual([
      'Priority 22 of 30',
      'Blocks 14 of 20',
      'Impact 10 of 20',
      'Project 15 of 15',
      'Size 8 of 15'
    ]);
  });

  it('opens the pane of a row on a click and on Enter, but not on a link', () => {
    const { container, onSelect } = mountPage(view());
    const row = container.querySelector('#refine-row-COD-2');
    if (!row) throw new Error('no row');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenLastCalledWith('COD-2');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    const link = row.querySelector('a');
    if (!link) throw new Error('no link');
    fireEvent.click(link);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('marks the selected row', () => {
    const { container } = mountPage(view(), {
      selected: 'COD-2',
      pane: <aside aria-label="Pane">pane</aside>
    });
    expect(
      container.querySelector('#refine-row-COD-2')?.getAttribute('aria-current')
    ).toBe('true');
    expect(container.querySelector('aside')).not.toBeNull();
  });

  it('turns the proposals filter on', () => {
    const { container, onFilter } = mountPage(view());
    const toggle = container.querySelector('[data-filter="proposals"]');
    if (!toggle) throw new Error('no switch');
    fireEvent.click(toggle);
    expect(onFilter).toHaveBeenCalledWith({ ...ALL, proposalsOnly: true });
  });

  it('says how many tickets a filter leaves', () => {
    const { container } = mountPage(
      view({ proposalsOnly: true, project: 'all' }),
      { filter: { proposalsOnly: true, project: 'all' } }
    );
    expect(container.querySelector('[data-count]')?.textContent).toBe(
      '3 tickets of 5'
    );
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('says so when a filter leaves nothing', () => {
    const { container } = mountPage(
      view({ proposalsOnly: true, project: 'none' })
    );
    expect(container.textContent).toContain('No ticket matches');
    expect(container.querySelector('table')).toBeNull();
  });
});

describe('RefinementPage colours', () => {
  const band = (container: HTMLElement, ticket: string) =>
    container.querySelector(`#refine-row-${ticket} [data-band]`);

  it('tints each score by its band, and a validity of obsolete wins over the number', () => {
    const data = refinement();
    data.index = data.index.map((row) =>
      (row as { ticket: string }).ticket === 'COD-1'
        ? {
            ...(row as object),
            parts: {
              ...(row as { parts: object }).parts,
              validity: { multiplier: 0.4, value: 'obsolete', evidence: [] }
            }
          }
        : row
    );
    const { container } = mountPage(
      refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES)
    );
    const bands = ['COD-1', 'COD-2', 'COD-3', 'COD-4', 'COD-5'].map((t) =>
      band(container, t)?.getAttribute('data-band')
    );
    expect(bands).toEqual(['obsolete', 'high', 'high', 'mid', 'low']);
    expect(band(container, 'COD-1')?.className).toContain('line-through');
    expect(band(container, 'COD-2')?.className).toContain('text-review-text');
    expect(band(container, 'COD-4')?.className).toContain('text-info-text');
    expect(band(container, 'COD-5')?.className).toContain(
      'text-muted-foreground'
    );
    expect(band(container, 'COD-2')?.className).not.toContain('line-through');
  });

  it('colours the change and shows the validity as a pill', () => {
    const { container } = mountPage(view());
    const change = (n: string) =>
      container.querySelector(`#refine-row-${n} .change`)?.className;
    expect(change('COD-1')).toContain('text-ok-text');
    expect(change('COD-4')).toContain('text-bad-text');
    expect(change('COD-2')).toContain('text-muted-foreground');
    expect(container.querySelector('#refine-row-COD-4')?.textContent).toContain(
      'unsure'
    );
  });

  it('shows a not-read pill instead of the validity for a ticket no run has read', () => {
    const { container } = mountPage(view());
    const cells = (n: string) =>
      container.querySelector(`#refine-row-${n}`)?.textContent ?? '';
    expect(cells('COD-5')).toContain('not read');
    expect(cells('COD-5')).not.toContain('valid');
    expect(cells('COD-4')).not.toContain('not read');
  });

  it('draws each bar in its part colour, with a legend of the parts', () => {
    const { container } = mountPage(view());
    const bars = [
      ...(container
        .querySelector('#refine-row-COD-1')
        ?.querySelectorAll('[role="progressbar"]') ?? [])
    ].map((p) => p.className);
    ['review', 'warn', 'bad', 'info', 'ok'].forEach((tone, i) => {
      expect(bars[i]).toContain(`indicator:bg-${tone}`);
    });
    expect(container.querySelector('[data-legend]')?.textContent).toBe(
      'PriorityBlocksImpactProjectSize'
    );
  });

  it('opens the help from the ? beside the last run, naming the score parts', () => {
    const { container } = mountPage(view());
    expect(document.body.querySelector('[data-help-content]')).toBeNull();
    const help = container.querySelector('[data-help]');
    if (!help) throw new Error('no help button');
    fireEvent.click(help);
    const content = document.body.querySelector('[data-help-content]');
    expect(content?.textContent).toContain(
      'priority up to 30, blocks up to 20, impact up to 20, project up to 15 and size up to 15'
    );
    expect(content?.textContent).toContain(`${DISMISS_DAYS} days`);
  });
});

const mountPane = (
  ticket: string,
  over: Partial<Parameters<typeof RefinementPane>[0]> = {}
) => {
  const row = refineRow(view(), ticket);
  if (!row) throw new Error(`no row ${ticket}`);
  const actions: RefinementActions = { accept: vi.fn(), dismiss: vi.fn() };
  const { container } = render(
    <RefinementPane
      {...EXTRAS}
      row={row}
      can
      actions={actions}
      accepting={new Set()}
      dismissing={new Set()}
      acceptNotes={new Map()}
      dismissNotes={new Map()}
      onClose={vi.fn()}
      {...over}
    />
  );
  return { container, actions };
};

describe('RefinementPane', () => {
  it('shows the score, each part with its points, cap and evidence, and the validity', () => {
    const { container } = mountPane('COD-4');
    expect(
      container.querySelector('[data-section="score"]')?.textContent
    ).toContain('40');
    const part = (key: string) =>
      container.querySelector(`[data-part="${key}"]`)?.textContent ?? '';
    expect(part('priority')).toContain('22 / 30');
    expect(part('priority')).toContain('Linear priority High');
    expect(part('project')).toContain('in an open project');
    expect(part('validity')).toContain('unsure, ×0.7');
    expect(part('validity')).toContain('the file it names moved');
    expect(container.querySelectorAll('[data-part]')).toHaveLength(6);
  });

  it('tints the score in the header and the score card, and shows the validity pill', () => {
    const { container } = mountPane('COD-4');
    const bands = [...container.querySelectorAll('[data-band]')];
    expect(bands.map((b) => b.getAttribute('data-band'))).toEqual([
      'mid',
      'mid'
    ]);
    expect(bands[0]?.parentElement?.textContent).toContain('unsure');
    expect(
      container.querySelector('[data-part="priority"] .bg-review')
    ).not.toBeNull();
    expect(
      container.querySelector('[data-section="score"] .text-bad-text')
        ?.textContent
    ).toBe('▼ 15');
  });

  it('flags a ticket no run has read in depth', () => {
    expect(mountPane('COD-5').container.textContent).toContain(
      'not read in depth'
    );
    expect(mountPane('COD-1').container.textContent).not.toContain(
      'not read in depth'
    );
  });

  it('shows no validity judgement in the score card of a ticket no run has read', () => {
    const validity = (ticket: string) =>
      mountPane(ticket).container.querySelector('[data-part="validity"]')
        ?.textContent;
    expect(validity('COD-5')).toContain('not read');
    expect(validity('COD-5')).not.toContain('×');
    expect(validity('COD-1')).toContain('×');
  });

  it('shows a not-read pill, not a validity, in the pane header of a ticket no run has read', () => {
    const pills = (ticket: string) =>
      [...mountPane(ticket).container.querySelectorAll('div, span')].filter(
        (e) =>
          e.children.length === 0 &&
          e.textContent === 'not read' &&
          !e.closest('[data-section="score"]')
      );
    expect(pills('COD-5')).toHaveLength(1);
    expect(pills('COD-1')).toHaveLength(0);
  });

  it('caps the score card at the part caps added up', () => {
    expect(
      mountPane('COD-4').container.querySelector('[data-section="score"]')
        ?.textContent
    ).toContain(`/ ${CAP_TOTAL}`);
  });

  it('shows a proposal with its kind, action, target, summary and evidence', () => {
    const [twin] = REFINE_OPEN;
    const { container } = mountPane('COD-1');
    const card = container.querySelector(`[data-proposal="${twin?.id}"]`);
    expect(card?.textContent).toContain('duplicate');
    expect(card?.textContent).toContain('merge');
    expect(card?.textContent).toContain('COD-99');
    expect(card?.textContent).toContain(twin?.summary);
    expect(card?.textContent).toContain('both name the same files');
  });

  it('sends Accept and Dismiss with the proposal', () => {
    const [twin] = REFINE_OPEN;
    const { container, actions } = mountPane('COD-1');
    const card = container.querySelector(`[data-proposal="${twin?.id}"]`);
    const button = (cmd: string) =>
      card?.querySelector<HTMLButtonElement>(`[data-cmd="${cmd}"]`);
    button('refine-accept')?.click();
    expect(actions.accept).toHaveBeenCalledWith(twin?.id, 'COD-1', 'merge');
    button('refine-dismiss')?.click();
    expect(actions.dismiss).toHaveBeenCalledWith(twin?.id);
  });

  it('disables the buttons without a control token and while a request is in flight', () => {
    const [twin] = REFINE_OPEN;
    const disabled = (container: HTMLElement) =>
      [...container.querySelectorAll<HTMLButtonElement>('[data-cmd]')].map(
        (b) => b.disabled
      );
    expect(disabled(mountPane('COD-1', { can: false }).container)).toEqual([
      true,
      true,
      true,
      true
    ]);
    expect(
      disabled(
        mountPane('COD-1', { accepting: new Set([twin?.id ?? '']) }).container
      )
    ).toEqual([true, true, false, false]);
    expect(
      disabled(
        mountPane('COD-1', { dismissing: new Set([twin?.id ?? '']) }).container
      )
    ).toEqual([true, true, false, false]);
  });

  it('shows why a request did not go through beside the proposal', () => {
    const [twin] = REFINE_OPEN;
    const { container } = mountPane('COD-1', {
      acceptNotes: new Map([[twin?.id ?? '', 'The command failed.']])
    });
    expect(
      container.querySelector(`[data-proposal="${twin?.id}"] [role="status"]`)
        ?.textContent
    ).toBe('The command failed.');
  });

  it('shows a dismissed proposal by its state, with no buttons', () => {
    const { container } = mountPane('COD-4');
    const card = container.querySelector(
      `[data-proposal="${REFINE_DISMISSED.id}"]`
    );
    expect(card?.getAttribute('data-state')).toBe('dismissed');
    expect(card?.textContent).toContain('dismissed');
    expect(card?.querySelector('button')).toBeNull();
  });

  it('shows an accept that applied nothing by its state, with Accept again', () => {
    const { container } = mountPane('COD-3');
    const card = container.querySelector(
      `[data-proposal="${REFINE_ACCEPTED.id}"]`
    );
    expect(card?.getAttribute('data-state')).toBe('accepted');
    expect(card?.textContent).toContain('not applied');
    expect(card?.querySelector('[data-accept-line]')).not.toBeNull();
    const names = [...(card?.querySelectorAll('button') ?? [])].map(
      (b) => b.textContent
    );
    expect(names.some((n) => n?.startsWith('Accept'))).toBe(true);
    expect(names.some((n) => n?.startsWith('Dismiss'))).toBe(true);
  });

  it('shows an applied proposal by its state, with no buttons and no note', () => {
    const { container } = mountPane('COD-2');
    const card = container.querySelector(
      `[data-proposal="${REFINE_APPLIED.id}"]`
    );
    expect(card?.getAttribute('data-state')).toBe('applied');
    expect(card?.textContent).toContain('applied');
    expect(card?.querySelector('button')).toBeNull();
    expect(card?.querySelector('[role="status"]')).toBeNull();
  });

  it('shows a pending proposal by its state, with no buttons', () => {
    const data = refinement();
    data.accepts = data.accepts.map((a) =>
      a.finding_id === REFINE_APPLIED.id ? { ...a, state: 'pending' } : a
    );
    const row = refineRow(
      refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES),
      'COD-2'
    );
    if (!row) throw new Error('no row');
    const { container } = render(
      <RefinementPane
        {...EXTRAS}
        row={row}
        can
        actions={{ accept: vi.fn(), dismiss: vi.fn() }}
        accepting={new Set()}
        dismissing={new Set()}
        acceptNotes={new Map()}
        dismissNotes={new Map()}
        onClose={vi.fn()}
      />
    );
    const card = container.querySelector(
      `[data-proposal="${REFINE_APPLIED.id}"]`
    );
    expect(card?.getAttribute('data-state')).toBe('pending');
    expect(card?.textContent).toContain('pending');
    expect(card?.querySelector('button')).toBeNull();
  });

  it.each([
    ['drafting', 'drafting'],
    ['drafted', 'draft posted']
  ])(
    'shows a %s proposal as "%s", with no buttons and no note',
    (state, label) => {
      const data = refinement();
      data.accepts = data.accepts.map((a) =>
        a.finding_id === REFINE_APPLIED.id
          ? { ...a, state, note: 'drafting on nuc' }
          : a
      );
      const row = refineRow(
        refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES),
        'COD-2'
      );
      if (!row) throw new Error('no row');
      const { container } = render(
        <RefinementPane
          {...EXTRAS}
          row={row}
          can
          actions={{ accept: vi.fn(), dismiss: vi.fn() }}
          accepting={new Set()}
          dismissing={new Set()}
          acceptNotes={new Map()}
          dismissNotes={new Map()}
          onClose={vi.fn()}
        />
      );
      const card = container.querySelector(
        `[data-proposal="${REFINE_APPLIED.id}"]`
      );
      expect(card?.getAttribute('data-state')).toBe(state);
      expect(card?.textContent).toContain(label);
      expect(card?.querySelector('button')).toBeNull();
      expect(card?.querySelector('[role="status"]')).toBeNull();
    }
  );

  // The accept of the applied fixture is at 09:10; its claim is at 10:00, so by 12:01 it is over 2 hours old
  const claimedPane = (
    over: Partial<ReturnType<typeof refinement>['accepts'][number]>,
    now: Date
  ) => {
    const data = refinement();
    data.accepts = data.accepts.map((a) =>
      a.finding_id === REFINE_APPLIED.id
        ? { ...a, claimed_at: '2026-12-21T10:00:00+00:00', ...over }
        : a
    );
    const row = refineRow(
      refinementView(data, refineDismissals(), ALL, now, NO_STATUSES),
      'COD-2'
    );
    if (!row) throw new Error('no row');
    const { container } = render(
      <RefinementPane
        {...EXTRAS}
        row={row}
        can
        actions={{ accept: vi.fn(), dismiss: vi.fn() }}
        accepting={new Set()}
        dismissing={new Set()}
        acceptNotes={new Map()}
        dismissNotes={new Map()}
        onClose={vi.fn()}
      />
    );
    return container.querySelector(`[data-proposal="${REFINE_APPLIED.id}"]`);
  };

  it('offers Accept again on a drafting proposal only when its claim is stale', () => {
    const drafting = { state: 'drafting', note: 'drafting on nuc' };
    expect(
      claimedPane(
        drafting,
        new Date('2026-12-21T11:59:00+00:00')
      )?.querySelector('[data-cmd="refine-accept"]')
    ).toBeNull();
    expect(
      claimedPane(
        drafting,
        new Date('2026-12-21T12:01:00+00:00')
      )?.querySelector('[data-cmd="refine-accept"]')
    ).not.toBeNull();
  });

  it('offers no Accept on a split whose apply claim is stale', () => {
    const card = claimedPane(
      { state: 'drafted', note: 'applying on nuc', action: 'split' },
      new Date('2026-12-21T12:01:00+00:00')
    );
    expect(card?.getAttribute('data-state')).toBe('drafted');
    expect(card?.querySelector('button')).toBeNull();
  });

  it('says what Accept does on each open proposal, and nothing once it is answered', () => {
    const rewrite = refineProposal('COD-1', 'vague', {
      kind: 'no-done',
      action: 'rewrite',
      target: undefined,
      summary: 'Rewrite it with a definition of done.'
    });
    const data = refinement();
    if (!data.latest) throw new Error('no run');
    data.latest = {
      ...data.latest,
      proposals: [...(data.latest.proposals as unknown[]), rewrite]
    };
    const row = refineRow(
      refinementView(data, refineDismissals(), ALL, NOW, NO_STATUSES),
      'COD-1'
    );
    if (!row) throw new Error('no row');
    const { container } = render(
      <RefinementPane
        {...EXTRAS}
        row={row}
        can
        actions={{ accept: vi.fn(), dismiss: vi.fn() }}
        accepting={new Set()}
        dismissing={new Set()}
        acceptNotes={new Map()}
        dismissNotes={new Map()}
        onClose={vi.fn()}
      />
    );
    const line = (id: string) =>
      container.querySelector(`[data-proposal="${id}"] [data-accept-line]`)
        ?.textContent;
    expect(line(rewrite.id)).toBe(
      'Accept: Drafts a new description for COD-1; your yes on the ticket applies it'
    );
    expect(line(REFINE_OPEN[0]?.id ?? '')).toBe(
      'Accept: Marks COD-1 as a duplicate of COD-99'
    );
    expect(line(REFINE_OPEN[1]?.id ?? '')).toBe('Accept: Cancels COD-1');
    const answered = mountPane('COD-4').container;
    expect(answered.querySelector('[data-accept-line]')).toBeNull();
  });

  it('shows why a proposal was refused, with Accept and Dismiss still there', () => {
    const { container, actions } = mountPane('COD-2');
    const card = container.querySelector(
      `[data-proposal="${REFINE_REFUSED.id}"]`
    );
    expect(card?.getAttribute('data-state')).toBe('refused');
    expect(card?.querySelector('[role="status"]')?.textContent).toBe(
      'refused: COD-72 is already canceled'
    );
    card
      ?.querySelector<HTMLButtonElement>('[data-cmd="refine-accept"]')
      ?.click();
    expect(actions.accept).toHaveBeenCalledWith(
      REFINE_REFUSED.id,
      'COD-2',
      'cancel'
    );
    expect(card?.querySelector('[data-cmd="refine-dismiss"]')).not.toBeNull();
  });

  it('says so when the run proposed nothing on the ticket', () => {
    const { container } = mountPane('COD-5');
    expect(container.textContent).toContain('No proposals');
    expect(container.querySelector('[data-proposal]')).toBeNull();
  });
});

describe('a ticket with a live status', () => {
  it('shows the status in its table row, none for a ticket in neither list', () => {
    const { container } = mountPage(view());
    const cells = (n: string) =>
      container.querySelector(`#refine-row-${n}`)?.textContent ?? '';
    expect(cells('COD-1')).toContain('In Progress');
    expect(cells('COD-3')).not.toContain('Progress');
  });

  it('ranks only the open tickets and folds the closed ones away', () => {
    const { container } = mountPage(view(ALL, WITH_CLOSED));
    expect(container.querySelector('#refine-row-COD-2')).toBeNull();
    const group = container.querySelector('[data-closed-group]');
    expect(group?.textContent).toContain('Closed since the run (1)');
    fireEvent.click(group?.querySelector('button') ?? container);
    expect(container.querySelector('#refine-row-COD-2')?.textContent).toContain(
      'Done'
    );
  });

  it('shows no closed group without a closed ticket', () => {
    const { container } = mountPage(view(ALL, STATUSES));
    expect(container.querySelector('[data-closed-group]')).toBeNull();
  });

  it('opens the closed group when the selected ticket is in it', () => {
    const { container } = mountPage(view(ALL, WITH_CLOSED), {
      selected: 'COD-2'
    });
    expect(container.querySelector('#refine-row-COD-2')).not.toBeNull();
  });

  it('says what a closed ticket still waits for in its row and in the header', () => {
    const closeAll = statusesOf(
      ...['COD-1', 'COD-2', 'COD-3', 'COD-4', 'COD-5'].map((id) =>
        issue(id, { status: 'Canceled', statusType: 'canceled' })
      )
    );
    const { container } = mountPage(view(ALL, closeAll), { selected: 'COD-1' });
    expect(
      container.querySelector('[data-run="proposals"]')?.textContent
    ).toMatch(/^none to accept · \d+ on closed tickets$/);
    expect(
      container.querySelector('[data-proposals="COD-1"]')?.textContent
    ).toBe('2 to dismiss');
  });

  it('says every indexed ticket is closed instead of a filter hiding them', () => {
    const closeAll = statusesOf(
      ...['COD-1', 'COD-2', 'COD-3', 'COD-4', 'COD-5'].map((id) =>
        issue(id, { status: 'Done', statusType: 'completed' })
      )
    );
    const { container } = mountPage(view(ALL, closeAll));
    expect(container.textContent).not.toContain('No ticket matches');
    expect(container.textContent).toContain('No open ticket in the index');
    expect(container.querySelector('[data-closed-group]')).not.toBeNull();
  });

  it('shows the status and the PR in the pane header', () => {
    const { container } = mountPane('COD-1', {
      pr: { number: 42, tone: 'ok' }
    });
    const header = container.querySelector('aside')?.textContent ?? '';
    expect(header).toContain('In Progress');
    expect(header).toContain('#42');
  });
});

describe('the pane of a closed ticket', () => {
  const pane = () => {
    const row = refineRow(
      refinementView(
        refinement(),
        refineDismissals(),
        ALL,
        NOW,
        statusesOf(
          issue('COD-1', { status: 'Canceled', statusType: 'canceled' })
        )
      ),
      'COD-1'
    );
    if (!row) throw new Error('no row');
    const actions: RefinementActions = { accept: vi.fn(), dismiss: vi.fn() };
    const { container } = render(
      <RefinementPane
        {...EXTRAS}
        row={row}
        can
        actions={actions}
        accepting={new Set()}
        dismissing={new Set()}
        acceptNotes={new Map()}
        dismissNotes={new Map()}
        onClose={vi.fn()}
      />
    );
    return { container, actions };
  };

  it('says the ticket is closed and offers Dismiss but not Accept', () => {
    const { container, actions } = pane();
    const card = container.querySelector(
      `[data-proposal="${REFINE_OPEN[0].id}"]`
    );
    expect(card?.querySelector('[data-ticket-closed]')?.textContent).toContain(
      'The ticket is closed (Canceled)'
    );
    expect(card?.querySelector('[data-cmd="refine-accept"]')).toBeNull();
    expect(card?.querySelector('[data-accept-line]')).toBeNull();
    const dismiss = card?.querySelector('[data-cmd="refine-dismiss"]');
    if (!dismiss) throw new Error('no dismiss');
    fireEvent.click(dismiss);
    expect(actions.dismiss).toHaveBeenCalledWith(REFINE_OPEN[0].id);
  });

  it('carries no rank', () => {
    expect(pane().container.querySelector('aside')?.textContent).not.toMatch(
      /#\d/
    );
  });
});

describe('the pane actions and Ask', () => {
  it('draws the ticket pane buttons and its ⋯ menu', () => {
    const onSelect = vi.fn();
    const { container } = mountPane('COD-1', {
      buttons: <button type="button">Merge</button>,
      menu: (
        <MoreMenu
          label="More actions for COD-1"
          items={[{ label: 'Open in Linear', onSelect }]}
        />
      )
    });
    expect(container.textContent).toContain('Merge');
    expect(
      container.querySelector('[aria-label="More actions for COD-1"]')
    ).not.toBeNull();
  });

  it('sends the ask press from Ask', () => {
    const onPress = vi.fn();
    const { container } = mountPane('COD-1', { onPress });
    const ask = container.querySelector('[aria-label="Ask about COD-1"]');
    if (!ask) throw new Error('no ask');
    fireEvent.click(ask);
    expect(onPress).toHaveBeenCalledWith(ASK);
  });
});
