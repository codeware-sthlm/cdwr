// @vitest-environment jsdom
import {
  SidebarProvider,
  useSidebar
} from '@codeware/shared/ui/shadcn/components/sidebar';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { View } from '../state';
import { NOW, filled } from '../view/fixtures';
import { BARS, type NavCount, type Page } from '../view/nav';

import { BottomBar } from './bottom-bar';
import { stubDom } from './dom-stubs';

const COUNTS: Partial<Record<Page, NavCount>> = {
  decide: { text: '5', tone: 'muted' },
  tickets: { text: '7', tone: 'muted' },
  overview: { text: '2', tone: 'warn' },
  queue: { text: '11', tone: 'muted' },
  sites: { text: '4', tone: 'muted' },
  agent: { text: '1', tone: 'bad' }
};

const mount = (view: View = 'overview') =>
  render(
    <SidebarProvider>
      <BottomBar
        m={model(filled(), NOW)}
        view={view}
        counts={COUNTS}
        connection={filled().data.connection}
        fresh=""
        onPage={vi.fn()}
        onSettings={vi.fn()}
      />
      <SidebarState />
    </SidebarProvider>
  );

/** The sidebar sheet's state, as the tests read it */
const SidebarState = () => {
  const { openMobile } = useSidebar();
  return <output data-testid="sheet">{String(openMobile)}</output>;
};

const current = () =>
  [...document.querySelectorAll('[aria-current="page"]')].map(
    (t) => (t as HTMLElement).dataset.tab
  );

/** The tabs carrying the More marker: it opens the sheet, so it is never aria-current */
const marked = () =>
  [...document.querySelectorAll('[data-active]')].map(
    (t) => (t as HTMLElement).dataset.tab
  );

const countOf = (page: string) =>
  document.querySelector(`[data-count="${page}"]`)?.textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BottomBar', () => {
  it('counts the phone tabs, Overview, Decide and Tickets among them', () => {
    stubDom(true);
    mount();
    expect(countOf('overview')).toBe('2');
    expect(countOf('decide')).toBe('5');
    expect(countOf('tickets')).toBe('7');
    expect(document.querySelector('[data-count="waiting"]')).toBeNull();
    expect(document.querySelector('[data-count="queue"]')).toBeNull();
  });

  it('has the phone tabs Overview, Decide and Tickets, in that order', () => {
    expect(BARS.phone.tabs).toEqual(['overview', 'decide', 'tickets']);
    stubDom(true);
    mount();
    expect(
      [...document.querySelectorAll('[data-tab]')].map(
        (t) => (t as HTMLElement).dataset.tab
      )
    ).toEqual(['overview', 'decide', 'tickets', 'more']);
  });

  it('counts the tablet tabs, Overview, Queue, Tickets and Sites among them', () => {
    stubDom(false, { width: 700 });
    mount();
    expect(countOf('overview')).toBe('2');
    expect(countOf('queue')).toBe('11');
    expect(countOf('tickets')).toBe('7');
    expect(countOf('sites')).toBe('4');
  });

  it('keeps the warn look on the needs tab of each bar', () => {
    stubDom(true);
    mount();
    expect(
      document
        .querySelector(`[data-count="${BARS.phone.needs}"]`)
        ?.className.includes('bg-warn')
    ).toBe(true);
    expect(
      document
        .querySelector('[data-count="decide"]')
        ?.className.includes('bg-muted')
    ).toBe(true);
  });

  it('marks the tab of the page, with the active look', () => {
    stubDom(true);
    mount('overview');
    expect(current()).toEqual(['overview']);
    expect(marked()).toEqual([]);
    const active = document.querySelector('[data-tab="overview"]');
    expect(active?.className).toContain('text-primary');
    expect(active?.className).toContain('after:bg-primary');
    expect(
      document.querySelector('[data-tab="decide"]')?.className
    ).not.toContain('text-primary');
  });

  it('marks More for a page only the sidebar holds', () => {
    stubDom(true);
    mount('platform');
    expect(marked()).toEqual(['more']);
    expect(current()).toEqual([]);
    expect(document.querySelector('[data-tab="more"]')?.className).toContain(
      'text-primary'
    );
  });

  it('marks Decide on the Dismiss pile page', () => {
    stubDom(true);
    mount('pile');
    expect(current()).toEqual(['decide']);
  });

  it('marks More on a tablet for a page its bar leaves out', () => {
    stubDom(false, { width: 700 });
    mount('chat');
    expect(marked()).toEqual(['more']);
    expect(current()).toEqual([]);
  });

  it('opens the More drawer on a phone, not the sidebar sheet', () => {
    stubDom(true);
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(document.querySelector('[data-tab="more"]') as Element);
    expect(screen.getByRole('dialog', { name: 'More' })).toBeTruthy();
    expect(screen.getByTestId('sheet').textContent).toBe('false');
    expect(marked()).toEqual(['more']);
  });

  it('opens the sidebar sheet on a tablet', () => {
    stubDom(false, { width: 700 });
    mount();
    fireEvent.click(document.querySelector('[data-tab="more"]') as Element);
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
    expect(screen.getByTestId('sheet').textContent).toBe('true');
  });

  it('renders nothing where the sidebar shows every page', () => {
    stubDom();
    mount();
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
  });
});

describe('BARS', () => {
  it('keeps each bar needs page among its tabs', () => {
    expect(BARS.phone.tabs).toContain(BARS.phone.needs);
    expect(BARS.tablet.tabs).toContain(BARS.tablet.needs);
  });
});
