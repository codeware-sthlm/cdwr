// @vitest-environment jsdom
import { SidebarProvider } from '@codeware/shared/ui/shadcn/components/sidebar';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BARS, type NavCount, type Page } from '../view/nav';

import { BottomBar } from './bottom-bar';
import { stubDom } from './dom-stubs';

const COUNTS: Partial<Record<Page, NavCount>> = {
  waiting: { text: '3', tone: 'warn' },
  'not-ready': { text: '5', tone: 'muted' },
  tickets: { text: '7', tone: 'muted' },
  needs: { text: '2', tone: 'warn' },
  queue: { text: '11', tone: 'muted' },
  sites: { text: '4', tone: 'muted' },
  agent: { text: '1', tone: 'bad' }
};

const mount = () =>
  render(
    <SidebarProvider>
      <BottomBar view="home" counts={COUNTS} onPage={vi.fn()} />
    </SidebarProvider>
  );

const countOf = (page: string) =>
  document.querySelector(`[data-count="${page}"]`)?.textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BottomBar', () => {
  it('counts the phone tabs, Not ready and Tickets among them', () => {
    stubDom(true);
    mount();
    expect(countOf('waiting')).toBe('3');
    expect(countOf('not-ready')).toBe('5');
    expect(countOf('tickets')).toBe('7');
    expect(document.querySelector('[data-count="home"]')).toBeNull();
    expect(document.querySelector('[data-count="queue"]')).toBeNull();
  });

  it('counts the tablet tabs, Queue and Sites among them', () => {
    stubDom(false, { width: 700 });
    mount();
    expect(countOf('needs')).toBe('2');
    expect(countOf('queue')).toBe('11');
    expect(countOf('sites')).toBe('4');
    expect(document.querySelector('[data-count="tickets"]')).toBeNull();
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
        .querySelector('[data-count="not-ready"]')
        ?.className.includes('bg-muted')
    ).toBe(true);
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
