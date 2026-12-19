import type { DocsTreeNode } from '@codeware/shared/util/docs/navigation';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  PayloadProvider,
  type PayloadValue
} from '../providers/PayloadProvider';

import { RenderDocsLanding } from './RenderDocsLanding';
import type { DocsNavItem } from './RenderDocsPage';

const leaf = (id: number, title: string, path: string) => ({
  id,
  title,
  path,
  children: []
});

const tree: Array<DocsTreeNode<DocsNavItem & { updatedAt?: string }>> = [
  {
    id: 1,
    title: 'Guide',
    path: 'guide',
    children: [1, 2, 3, 4, 5].map((n) =>
      leaf(10 + n, `Guide page ${n}`, `guide/page-${n}`)
    )
  },
  { id: 2, title: 'Reference', path: 'reference', children: [] }
];

const recent = [
  { id: 11, title: 'Older', path: 'guide/older', updatedAt: '2026-10-01' },
  { id: 12, title: 'Newest', path: 'guide/newest', updatedAt: '2026-11-22' },
  { id: 13, title: 'Middle', path: 'guide/middle', updatedAt: '2026-11-01' }
];

const setup = (locale = 'en') => {
  // The provider mounts a toaster, which asks the browser about colour scheme
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
  return render(
    <PayloadProvider
      value={{ locale, navigate: vi.fn() } as unknown as PayloadValue}
    >
      <RenderDocsLanding tree={tree} recent={recent} />
    </PayloadProvider>
  );
};

describe('RenderDocsLanding', () => {
  it('renders the title and the lead', () => {
    setup();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Documentation' })
    ).toBeTruthy();
    expect(
      screen.getByText('Guides and reference for the platform.')
    ).toBeTruthy();
  });

  it('shows a card for each section with its first four pages', () => {
    setup();

    const section = screen.getByRole('link', { name: 'Guide' });

    expect(section.getAttribute('href')).toBe('/docs/guide');
    expect(
      screen.getByRole('link', { name: 'Reference' }).getAttribute('href')
    ).toBe('/docs/reference');
    expect(
      screen.getByRole('link', { name: 'Guide page 4' }).getAttribute('href')
    ).toBe('/docs/guide/page-4');
    expect(screen.queryByRole('link', { name: 'Guide page 5' })).toBeNull();
  });

  it('lists the recently updated docs, newest first, with their date', () => {
    setup();

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Recently updated'
    });
    const items = within(
      heading.closest('section') as HTMLElement
    ).getAllByRole('listitem');

    expect(items.map((item) => item.textContent)).toEqual([
      'NewestNovember 22, 2026',
      'MiddleNovember 1, 2026',
      'OlderOctober 1, 2026'
    ]);
  });

  it('is written in Swedish', () => {
    setup('sv');

    expect(
      screen.getByRole('heading', { level: 1, name: 'Dokumentation' })
    ).toBeTruthy();
    expect(screen.getByText('Nyligen uppdaterat')).toBeTruthy();
  });
});
