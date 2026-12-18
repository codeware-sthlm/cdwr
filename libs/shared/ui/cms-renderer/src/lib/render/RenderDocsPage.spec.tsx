import type { DocsTreeNode } from '@codeware/shared/util/docs/navigation';
import type { Doc } from '@codeware/shared/util/payload-types';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  PayloadProvider,
  type PayloadValue
} from '../providers/PayloadProvider';

import { type DocsNavItem, RenderDocsPage } from './RenderDocsPage';

const heading = (tag: string, text: string) => ({
  type: 'heading',
  tag,
  version: 1,
  children: [{ type: 'text', text, version: 1 }]
});

const content = {
  root: {
    type: 'root',
    version: 1,
    direction: 'ltr',
    format: '',
    indent: 0,
    children: [
      heading('h2', 'Setup'),
      heading('h3', 'Install'),
      heading('h2', 'Usage')
    ]
  }
} as unknown as Doc['content'];

const doc = {
  id: 2,
  title: 'Middle doc',
  path: 'guide/middle',
  content,
  source: { path: 'docs/middle.md', commit: 'abc123' },
  updatedAt: '2026-11-22T12:00:00.000Z',
  createdAt: '2026-11-22T12:00:00.000Z'
} as unknown as Doc;

const tree: Array<DocsTreeNode<DocsNavItem>> = [
  {
    id: 1,
    title: 'Guide',
    path: 'guide',
    children: [
      { id: 2, title: 'Middle doc', path: 'guide/middle', children: [] },
      { id: 3, title: 'Last doc', path: 'guide/last', children: [] }
    ]
  }
];

const setup = (value: Doc = doc, locale = 'en') => {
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
      <RenderDocsPage doc={value} tree={tree} />
    </PayloadProvider>
  );
};

describe('RenderDocsPage', () => {
  it('renders the title', () => {
    setup();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Middle doc' })
    ).toBeTruthy();
  });

  it('lists the docs in the navigation and marks the current one', () => {
    setup();

    const nav = screen.getByRole('navigation', { name: 'Navigation' });
    const current = within(nav).getByRole('link', { name: 'Middle doc' });

    expect(current.getAttribute('href')).toBe('/docs/guide/middle');
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Guide' }).getAttribute('href')
    ).toBe('/docs/guide');
    expect(
      within(nav)
        .getByRole('link', { name: 'Last doc' })
        .getAttribute('aria-current')
    ).toBeNull();
  });

  it('shows breadcrumbs with the current doc as the page', () => {
    setup();

    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });

    expect(
      within(crumbs).getByRole('link', { name: 'Guide' }).getAttribute('href')
    ).toBe('/docs/guide');
    expect(within(crumbs).getByText('Middle doc').tagName).toBe('SPAN');
  });

  it('links to the previous and next doc', () => {
    setup();

    const previous = screen.getByText('Previous').closest('a');
    const next = screen.getByText('Next').closest('a');

    expect(previous?.getAttribute('href')).toBe('/docs/guide');
    expect(next?.getAttribute('href')).toBe('/docs/guide/last');
  });

  it('lists the h2 and h3 headings in the table of contents', () => {
    setup();

    const toc = screen.getByRole('navigation', { name: 'On this page' });
    const links = within(toc).getAllByRole('link');

    expect(links.map((link) => link.textContent)).toEqual([
      'Setup',
      'Install',
      'Usage'
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#setup',
      '#install',
      '#usage'
    ]);
  });

  it('links to the source at its commit', () => {
    setup();

    const link = screen.getByRole('link', { name: 'View source' });

    expect(link.getAttribute('href')).toBe(
      'https://github.com/codeware-sthlm/cdwr/blob/abc123/docs/middle.md'
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
    expect(screen.getByText('Last updated November 22, 2026')).toBeTruthy();
  });

  it('labels the source line in Swedish', () => {
    setup(doc, 'sv');

    expect(screen.getByText('Senast uppdaterad 22 november 2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Visa källa' })).toBeTruthy();
  });

  it('leaves out the source line without a source', () => {
    setup({ ...doc, source: undefined });

    expect(screen.queryByRole('link', { name: 'View source' })).toBeNull();
    expect(screen.queryByText(/Last updated/)).toBeNull();
  });
});
