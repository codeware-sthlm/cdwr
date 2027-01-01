// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { View } from '../state';
import { NOW, filled } from '../view/fixtures';
import { type NavCount, PAGE_TITLE, type Page } from '../view/nav';

import { stubDom } from './dom-stubs';
import { MoreDrawer } from './more-drawer';

vi.mock('../../build-info', () => ({ deskSha: () => null }));

const PAGES: Page[] = ['pile', 'platform', 'progress', 'chat'];

const COUNTS: Partial<Record<Page, NavCount>> = {
  pile: { text: '3', tone: 'muted' },
  platform: { text: '2', tone: 'bad' },
  progress: { text: '1', tone: 'warn' }
};

const mount = (view: View = 'overview') => {
  const calls: string[] = [];
  const onOpenChange = vi.fn((open: boolean) => calls.push(`open:${open}`));
  const onPage = vi.fn((page: Page) => calls.push(`page:${page}`));
  const onSettings = vi.fn(() => calls.push('settings'));
  const onClosed = vi.fn();
  render(
    <MoreDrawer
      open
      onOpenChange={onOpenChange}
      m={model(filled(), NOW)}
      view={view}
      counts={COUNTS}
      connection={filled().data.connection}
      fresh=""
      onPage={onPage}
      onSettings={onSettings}
      onClosed={onClosed}
    />
  );
  return { calls, onOpenChange, onPage, onSettings, onClosed };
};

const row = (page: string) =>
  document.querySelector<HTMLElement>(`[data-view="${page}"]`);

beforeEach(() => stubDom(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MoreDrawer', () => {
  it('is a dialog named More', () => {
    mount();
    expect(screen.getByRole('dialog', { name: 'More' })).toBeTruthy();
  });

  it('lists the pages the phone bar has no tab for, with their titles', () => {
    mount();
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-view]')].map(
        (r) => r.dataset.view
      )
    ).toEqual(PAGES);
    for (const page of PAGES)
      expect(row(page)?.textContent).toContain(PAGE_TITLE[page]);
  });

  it('shows the counts with their tone, and none where there is no count', () => {
    mount();
    const badge = (page: string) =>
      document.querySelector<HTMLElement>(`[data-count="${page}"]`);
    expect(badge('pile')?.textContent).toBe('3');
    expect(badge('pile')?.className).toContain('bg-muted');
    expect(badge('platform')?.textContent).toBe('2');
    expect(badge('platform')?.className).toContain('bg-bad/15');
    expect(badge('progress')?.className).toContain('bg-warn/15');
    expect(badge('chat')).toBeNull();
  });

  it('marks the current view', () => {
    mount('platform');
    expect(
      [...document.querySelectorAll('[aria-current="page"]')].map(
        (r) => (r as HTMLElement).dataset.view
      )
    ).toEqual(['platform']);
    expect(row('platform')?.className).toContain('bg-accent');
    expect(row('chat')?.className).not.toContain('bg-accent');
  });

  it('closes with Close', () => {
    const { onOpenChange } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes with Escape', () => {
    const { onOpenChange } = mount();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes with a click on the overlay', async () => {
    const { onOpenChange } = mount();
    const overlay = document.querySelector('[data-slot="drawer-overlay"]');
    expect(overlay).not.toBeNull();
    // Radix listens for a press outside only from the tick after it mounts
    await new Promise((r) => setTimeout(r, 10));
    fireEvent.pointerDown(overlay as Element);
    fireEvent.click(overlay as Element);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes before it opens a page', () => {
    const { calls, onPage } = mount();
    fireEvent.click(row('chat') as HTMLElement);
    expect(onPage).toHaveBeenCalledWith('chat');
    expect(calls).toEqual(['open:false', 'page:chat']);
  });

  it('closes before it opens Settings', () => {
    const { calls, onSettings } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['open:false', 'settings']);
  });

  it('shows the connection and links the GitHub App, without ids', () => {
    mount();
    expect(document.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(document.querySelector('#status')).toBeNull();
    expect(document.querySelector('#version')).toBeNull();
    expect(
      document.querySelector<HTMLAnchorElement>(
        'a[href*="apps/codeware-agent"]'
      )?.textContent
    ).toContain('codeware-agent');
    expect(screen.getByText('local build')).toBeTruthy();
  });
});
