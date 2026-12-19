import type { DocsTreeNode } from '@codeware/shared/util/docs/navigation';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  PayloadProvider,
  type PayloadValue
} from '../providers/PayloadProvider';

import { RenderDocsLayout } from './RenderDocsLayout';
import type { DocsNavItem } from './RenderDocsPage';

const tree: Array<DocsTreeNode<DocsNavItem>> = [
  {
    id: 1,
    title: 'Guide',
    path: 'guide',
    children: [
      { id: 2, title: 'Middle doc', path: 'guide/middle', children: [] },
      { id: 3, title: 'Last doc', path: 'guide/last', children: [] }
    ]
  },
  {
    id: 4,
    title: 'Reference',
    path: 'reference',
    children: [{ id: 5, title: 'API doc', path: 'reference/api', children: [] }]
  }
];

const setup = (pathname = '/docs/guide/middle') => {
  // The provider mounts a toaster and the sidebar asks whether it is on a
  // phone, which both ask the browser about media queries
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
      value={
        {
          locale: 'en',
          navigate: vi.fn(),
          getCurrentPath: () => pathname
        } as unknown as PayloadValue
      }
    >
      <RenderDocsLayout
        tree={tree}
        banner={<p>Banner</p>}
        search={{
          field: <button>Search field</button>,
          icon: <button>Search icon</button>
        }}
      >
        <p>Page content</p>
      </RenderDocsLayout>
    </PayloadProvider>
  );
};

describe('RenderDocsLayout', () => {
  it('renders the banner and the page', () => {
    setup();

    expect(screen.getByText('Banner')).toBeTruthy();
    expect(screen.getByText('Page content')).toBeTruthy();
  });

  it('marks the current page', () => {
    setup();

    const nav = screen.getByRole('navigation', { name: 'Navigation' });

    expect(
      within(nav)
        .getByRole('link', { name: 'Middle doc' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(
      within(nav)
        .getByRole('link', { name: 'Last doc' })
        .getAttribute('aria-current')
    ).toBeNull();
  });

  it('opens the current section and folds the others', () => {
    setup();

    const nav = screen.getByRole('navigation', { name: 'Navigation' });

    expect(
      within(nav)
        .getByRole('button', { name: 'Toggle Guide' })
        .getAttribute('aria-expanded')
    ).toBe('true');
    expect(
      within(nav)
        .getByRole('button', { name: 'Toggle Reference' })
        .getAttribute('aria-expanded')
    ).toBe('false');
    expect(within(nav).queryByRole('link', { name: 'API doc' })).toBeNull();
  });

  it('links the group heading to the section page', () => {
    setup();

    const nav = screen.getByRole('navigation', { name: 'Navigation' });

    expect(
      within(nav).getByRole('link', { name: 'Guide' }).getAttribute('href')
    ).toBe('/docs/guide');
    expect(
      within(nav).getByRole('link', { name: 'Reference' }).getAttribute('href')
    ).toBe('/docs/reference');
  });

  it('shows the breadcrumbs of the current page', () => {
    setup();

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });

    expect(
      within(crumbs).getByRole('link', { name: 'Guide' }).getAttribute('href')
    ).toBe('/docs/guide');
    expect(within(crumbs).getByText('Middle doc').tagName).toBe('SPAN');
  });

  it('shows only the docs title in the breadcrumbs on the landing', () => {
    setup('/docs');

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });

    const page = within(crumbs).getByText('Documentation');

    expect(page.tagName).toBe('SPAN');
    expect(page.getAttribute('aria-current')).toBe('page');
  });

  it('renders the search as a field and as an icon', () => {
    setup();

    expect(screen.getByRole('button', { name: 'Search field' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search icon' })).toBeTruthy();
  });
});
