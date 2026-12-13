// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import { type DeskState, createState } from '../state';
import { NOW, filled, sentryIssue, sentryReport } from '../view/fixtures';

import { HIDE, SentryPage } from './sentry';

afterEach(cleanup);

const mount = (s: DeskState, selected: string | null = null, pane = false) => {
  const onSelect = vi.fn();
  const { container } = render(
    <SentryPage
      m={model(s, NOW)}
      selected={selected}
      onSelect={onSelect}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
    />
  );
  return { container, onSelect };
};

/** A desk whose open tickets are the given sentry tickets */
const desk = (...read: [string, ReturnType<typeof sentryReport>][]) => {
  const s = createState();
  s.data.buckets.set(
    'unstarted',
    read.map(([id], i) => sentryIssue(id, `CMS-${i + 1}`))
  );
  for (const [id, report] of read) {
    s.details.set(id, {
      steps: 0,
      done: 0,
      next: null,
      idea: null,
      sentry: report,
      blockedBy: [],
      pr: null,
      prAt: null
    });
  }
  return s;
};

describe('SentryPage', () => {
  it('shows an empty state without a sentry ticket', () => {
    const { container } = mount(filled());
    expect(container.querySelector('table')).toBeNull();
    expect(container.textContent).toContain('No Sentry tickets');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('shows Loading… and no empty state before the runs are read', () => {
    const { container } = mount(createState());
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'Loading…'
    );
    expect(container.textContent).not.toContain('No Sentry tickets');
  });

  it('draws a row per ticket', () => {
    const { container } = mount(
      desk(
        ['COD-1', sentryReport()],
        ['COD-2', sentryReport({ verdict: 'noise' })]
      )
    );
    expect(
      [...container.querySelectorAll('tbody tr')].map((r) => r.id)
    ).toEqual(['sentry-row-COD-1', 'sentry-row-COD-2']);
  });

  it('shows the verdict, short id, tenant, release and todo of a row', () => {
    const tr = mount(desk(['COD-1', sentryReport()])).container.querySelector(
      'tbody tr'
    );
    expect(tr?.querySelector('.verdict')?.textContent).toBe('bug');
    expect(tr?.querySelector('.short-id')?.textContent).toBe('CMS-1');
    expect(tr?.querySelector('.tenant')?.textContent).toBe('acme');
    expect(tr?.querySelector('.release')?.textContent).toBe('cdwr-cms@1.2.3');
    expect(tr?.querySelector('.what')?.textContent).toBe('page query fails');
    expect(tr?.querySelector('.todo')?.textContent).toBe(
      'Ready it (agent:ready) or cancel it'
    );
  });

  it('hides the wide columns by the width of the list, and keeps Fails', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]));
    const head = (name: string) =>
      [...container.querySelectorAll('thead th')].find(
        (h) => h.textContent === name
      );
    expect(head('Tenant')?.className).toContain(HIDE.tenant);
    expect(head('Release')?.className).toContain(HIDE.release);
    expect(head('To do')?.className).toContain(HIDE.todo);
    expect(head('Fails')?.className ?? '').not.toContain('@max-');
    expect(container.querySelector('tbody .what')?.className).toContain(
      'min-w-40'
    );
  });

  it('links to the ticket and to Sentry in new tabs, without opening the pane', () => {
    const { container, onSelect } = mount(desk(['COD-1', sentryReport()]));
    const links = Array.from(container.querySelectorAll('tbody a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['COD-1', 'https://linear.app/codeware/issue/COD-1'],
      ['Sentry', 'https://codeware.sentry.io/issues/123/']
    ]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      fireEvent.click(a);
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('lets a click on a link reach the document, for the desk app to open it', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]));
    const seen = vi.fn();
    document.addEventListener('click', seen);
    try {
      for (const a of container.querySelectorAll('tbody a')) {
        fireEvent.click(a);
      }
    } finally {
      document.removeEventListener('click', seen);
    }
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('shows a dash for what a row lacks, and no Sentry link', () => {
    const tr = mount(
      desk([
        'COD-1',
        sentryReport({ verdict: null, release: null, tenant: null, url: null })
      ])
    ).container.querySelector('tbody tr');
    expect(tr?.querySelector('.verdict')?.textContent).toBe('unread');
    expect(tr?.querySelector('.tenant')?.textContent).toBe('–');
    expect(tr?.querySelector('.release')?.textContent).toBe('–');
    expect(tr?.querySelectorAll('a')).toHaveLength(1);
  });

  it('shows a dash as the verdict of a ticket not read yet', () => {
    const s = desk();
    s.data.buckets.set('unstarted', [sentryIssue('COD-1', 'CMS-1')]);
    const tr = mount(s).container.querySelector('tbody tr');
    expect(tr?.querySelector('.verdict')?.textContent).toBe('–');
    expect(tr?.querySelector('.todo')?.textContent).toBe('Reading the ticket…');
  });

  it('opens the pane of a row on click, Enter and Space', () => {
    const { container, onSelect } = mount(desk(['COD-1', sentryReport()]));
    const tr = container.querySelector('tbody tr') as HTMLElement;
    fireEvent.click(tr);
    fireEvent.keyDown(tr, { key: 'Enter' });
    fireEvent.keyDown(tr, { key: ' ' });
    expect(onSelect.mock.calls).toEqual([['COD-1'], ['COD-1'], ['COD-1']]);
  });

  it('marks the selected row and draws the pane beside the list', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]), 'COD-1', true);
    const tr = container.querySelector('tbody tr');
    expect(tr?.getAttribute('data-state')).toBe('selected');
    expect(tr?.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('aside')).not.toBeNull();
  });
});
