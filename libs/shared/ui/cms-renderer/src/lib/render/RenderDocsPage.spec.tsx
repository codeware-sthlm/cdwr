import type { DocsTreeNode } from '@codeware/shared/util/docs/navigation';
import type { Doc } from '@codeware/shared/util/payload-types';
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

/** The headings the page observes and the callback to tell the page about them */
const observed: Array<Element> = [];
let notify: IntersectionObserverCallback | undefined;

const intersect = (target: Element, isIntersecting: boolean) =>
  notify?.(
    [{ target, isIntersecting } as IntersectionObserverEntry],
    {} as IntersectionObserver
  );

const isCurrent = (link: HTMLElement) => link.hasAttribute('aria-current');

beforeEach(() => {
  observed.length = 0;
  notify = undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        notify = callback;
      }
      observe = (element: Element) => observed.push(element);
      disconnect = vi.fn();
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const setup = (
  value: Doc = doc,
  locale = 'en',
  docsTree: Array<DocsTreeNode<DocsNavItem>> = tree
) => {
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
      <RenderDocsPage doc={value} tree={docsTree} />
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

  it('leaves the navigation and breadcrumbs to the layout', () => {
    setup();

    expect(screen.queryByRole('navigation', { name: 'Navigation' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.queryByText('In this section')).toBeNull();
  });

  it('shows cards for the docs under the doc', () => {
    setup({ ...doc, id: 1, title: 'Guide', path: 'guide' });

    expect(
      screen.getByRole('heading', { level: 2, name: 'In this section' })
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Middle doc' }).getAttribute('href')
    ).toBe('/docs/guide/middle');
    expect(
      screen.getByRole('link', { name: 'Last doc' }).getAttribute('href')
    ).toBe('/docs/guide/last');
  });

  it('lists up to three docs under each card', () => {
    setup({ ...doc, id: 1, title: 'Guide', path: 'guide' }, 'en', [
      {
        id: 1,
        title: 'Guide',
        path: 'guide',
        children: [
          {
            id: 2,
            title: 'Middle doc',
            path: 'guide/middle',
            children: ['A', 'B', 'C', 'D'].map((title, i) => ({
              id: 10 + i,
              title: `Deep ${title}`,
              path: `guide/middle/${title}`,
              children: []
            }))
          }
        ]
      }
    ]);

    expect(screen.getByText('Deep A')).toBeTruthy();
    expect(screen.getByText('Deep C')).toBeTruthy();
    expect(screen.queryByText('Deep D')).toBeNull();
  });

  it('marks the heading the reader is at in the table of contents', () => {
    setup();
    const toc = screen.getByRole('navigation', { name: 'On this page' });

    expect(observed.map((element) => element.id)).toEqual([
      'setup',
      'install',
      'usage'
    ]);
    expect(within(toc).queryAllByRole('link').filter(isCurrent)).toHaveLength(
      0
    );

    act(() => {
      intersect(observed[2], true);
    });

    const current = within(toc).getByRole('link', { name: 'Usage' });
    expect(current.getAttribute('aria-current')).toBe('location');
    expect(current.className).toContain('text-core-link');
    expect(
      within(toc).getByRole('link', { name: 'Setup' }).className
    ).toContain('text-muted-foreground');
  });

  it('lists the headings in a menu below xl', () => {
    setup();

    expect(screen.getByRole('button', { name: /On this page/ })).toBeTruthy();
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

  it('dates the source line by the file commit when known', () => {
    setup({
      ...doc,
      source: { ...doc.source, committedAt: '2026-10-05T08:00:00.000Z' }
    });

    expect(screen.getByText('Last updated October 5, 2026')).toBeTruthy();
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
