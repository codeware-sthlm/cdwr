// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tenantsView } from '../../tenants/status';
import { model } from '../model';
import { OverviewSeen } from '../seen';
import type { DeskState } from '../state';
import { NOW, down, filled } from '../view/fixtures';
import { loopsOf } from '../view/loops';
import { inMotion, needsRows } from '../view/overview';

import { stubDom } from './dom-stubs';
import type { OverviewActions } from './overview';
import { PhoneOverview } from './phone-overview';

beforeEach(() => {
  stubDom(true);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const actions = (): OverviewActions => ({
  onPage: vi.fn(),
  onSites: vi.fn(),
  onQueue: vi.fn(),
  onPress: vi.fn(),
  onSeeProblems: vi.fn(),
  onTicket: vi.fn()
});

const mount = (s: DeskState = filled(), a = actions()) => {
  const m = model(s, NOW);
  const utils = render(
    <OverviewSeen>
      {(mark) => (
        <PhoneOverview
          m={m}
          state={s}
          now={NOW}
          tenants={tenantsView(s.data.tenants, NOW)}
          motions={inMotion(m, s.data.githubEvents, s.data.deployRuns, NOW)}
          loops={m.runs ? loopsOf(m, s.details, NOW) : []}
          needs={m.runs ? needsRows(m, s.details, NOW) : []}
          actions={a}
          mark={mark}
        />
      )}
    </OverviewSeen>
  );
  return { ...utils, a };
};

describe('PhoneOverview', () => {
  it('draws the pills, the loops, In flight, Decide and the digest, in that order', () => {
    const { container } = mount();
    const order = [
      '[data-testid="phone-pills"]',
      '[aria-label="Open loops"]',
      '[data-testid="phone-flight"]',
      '[data-testid="decide-chips"]',
      '[data-testid="phone-digest"]'
    ].map((sel) => {
      const found = container.querySelector(sel);
      if (!found) throw new Error(`no ${sel}`);
      return found;
    });
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1].compareDocumentPosition(order[i])).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
  });

  it('has a pill for each state widget, a button only where the phone has its page', () => {
    const { container, a } = mount();
    const pills = [...container.querySelectorAll<HTMLElement>('[data-pill]')];
    expect(pills.map((p) => [p.dataset.pill, p.tagName])).toEqual([
      ['sites', 'BUTTON'],
      ['deploys', 'BUTTON'],
      ['database', 'DIV'],
      ['sentry', 'DIV'],
      ['agent', 'DIV']
    ]);
    fireEvent.click(pills[1]);
    expect(a.onPage).toHaveBeenLastCalledWith('platform');
  });

  it('lists the open loops by group, each row opening its ticket', () => {
    const { container, a } = mount();
    const rows = container.querySelectorAll('[data-loop]');
    expect(rows.length).toBeGreaterThan(0);
    const groups = [
      ...container.querySelectorAll<HTMLElement>('[data-group][role="group"]')
    ];
    expect(groups.length).toBeGreaterThan(0);
    const first = rows[0] as HTMLElement;
    fireEvent.click(first.querySelector('[data-open]') as HTMLElement);
    expect(a.onTicket).toHaveBeenCalledTimes(1);
  });

  it('shows a ticketless gap loop from a cleanup row without an open target: the phone has no Queue page', () => {
    const s = filled();
    const m = model(s, NOW);
    const a = actions();
    const { container } = render(
      <PhoneOverview
        m={m}
        state={s}
        now={NOW}
        tenants={tenantsView(s.data.tenants, NOW)}
        motions={[]}
        loops={[
          {
            id: 'gap:cleanup-1',
            kind: 'gap',
            group: 'broken',
            ticket: null,
            title: null,
            since: null,
            why: 'A branch is left behind',
            detail: null,
            action: null
          }
        ]}
        needs={[]}
        actions={a}
        mark={null}
      />
    );
    const row = container.querySelector('[data-loop="gap:cleanup-1"]');
    expect(row?.textContent).toContain('A branch is left behind');
    expect(row?.querySelector('[data-open]')).toBeNull();
    expect(a.onQueue).not.toHaveBeenCalled();
  });

  it('keeps a watching loop quiet: no button on its row', () => {
    const { container } = mount();
    for (const row of container.querySelectorAll(
      '[data-loop][data-group="watching"]'
    ))
      expect(row.querySelectorAll('button')).toHaveLength(1);
  });

  it('shows In flight as one line that opens In progress', () => {
    const { a } = mount();
    const line = screen.getByTestId('phone-flight');
    expect(line.textContent).toContain('In flight');
    fireEvent.click(within(line).getByRole('button'));
    expect(a.onPage).toHaveBeenLastCalledWith('progress');
  });

  it('says it is loading before the queue arrives', () => {
    const s = filled();
    s.data.runs = null;
    mount(s);
    expect(screen.getByTestId('phone-flight').textContent).toContain(
      'Loading…'
    );
  });

  it('draws Decide chips for what the phone opens, the Not ready deck going to the Queue tab the page maps to Decide', () => {
    const { container, a } = mount();
    const chips = container.querySelectorAll('[data-decide]');
    expect([...chips].map((c) => (c as HTMLElement).dataset.decide)).toEqual([
      'not-ready'
    ]);
    fireEvent.click(chips[0]);
    expect(a.onQueue).toHaveBeenLastCalledWith('not-ready');
  });

  it('folds the digest, with the time it counts from, and links it to Activity', () => {
    const { a } = mount();
    const digest = screen.getByTestId('phone-digest') as HTMLDetailsElement;
    expect(digest.tagName).toBe('DETAILS');
    expect(digest.open).toBe(false);
    expect(within(digest).getAllByText('last 24 h').length).toBeGreaterThan(0);
    fireEvent.click(within(digest).getByRole('button', { name: 'Activity →' }));
    expect(a.onPage).toHaveBeenLastCalledWith('activity');
  });

  it('draws the problems it is given between the pills and the loops', () => {
    const s = down(filled());
    const m = model(s, NOW);
    const { container } = render(
      <PhoneOverview
        m={m}
        state={s}
        now={NOW}
        tenants={tenantsView(s.data.tenants, NOW)}
        motions={[]}
        loops={[]}
        needs={[]}
        actions={actions()}
        mark={null}
        problems={<div role="alert">Problem</div>}
      />
    );
    const alert = container.querySelector('[role="alert"]') as Node;
    expect(
      container
        .querySelector('[data-testid="phone-pills"]')
        ?.compareDocumentPosition(alert)
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
