'use client';

import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@codeware/shared/ui/shadcn/components/dropdown-menu';
// The browser-safe entry; the package root reads the file system
import {
  type DocsTreeNode,
  docsNeighbours,
  docsUrl,
  repoBlobUrl,
  tocHeadings
} from '@codeware/shared/util/docs/navigation';
import { t } from '@codeware/shared/util/i18n';
import type { Doc } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon
} from 'lucide-react';

import { RichText } from '../blocks/RichText';
import { usePayload } from '../providers/PayloadProvider';
import { handleAsRoute } from '../utils/internal-link';
import { formatPostDate } from '../utils/post-date';

import { useActiveHeading } from './use-active-heading';

/** What the navigation needs of a doc in the tree */
export type DocsNavItem = { id: number | string; title: string; path: string };

type RenderDocsPageProps = {
  /**
   * The doc to render.
   * The app is responsible for fetching it and handling 404s.
   */
  doc: Doc;
  /**
   * Every doc the visitor may read, nested by parent
   * (`buildDocsTree` from `@codeware/shared/util/docs/navigation`).
   */
  tree: Array<DocsTreeNode<DocsNavItem>>;
};

/** The most children of a child shown on its card */
const CARD_GRANDCHILDREN = 3;

const findNode = (
  tree: Array<DocsTreeNode<DocsNavItem>>,
  path: string
): DocsTreeNode<DocsNavItem> | undefined => {
  for (const node of tree) {
    if (node.path === path) return node;
    const found = findNode(node.children, path);
    if (found) return found;
  }
  return undefined;
};

/**
 * Framework-agnostic docs page renderer.
 *
 * Renders a doc with:
 * - The title and the rich text content with heading anchors
 * - An "On this page" table of contents from `xl` and a menu of it below,
 *   following the heading the reader is at
 * - Cards for the docs under it, when it has any
 * - Previous and next links and, for an imported doc, where it comes from
 *
 * The docs navigation, search and breadcrumbs belong to the docs layout.
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching the doc by path and the docs to nest into `tree`
 * - Handling 404 cases (if the doc is null/undefined)
 * - Providing PayloadProvider context
 */
export function RenderDocsPage({ doc, tree }: RenderDocsPageProps) {
  const { locale, localizePath, navigate } = usePayload();

  const { previous, next } = docsNeighbours(tree, doc.path);
  const headings = tocHeadings(doc.content);
  const activeId = useActiveHeading(headings.map((heading) => heading.id));
  const sourcePath = doc.source?.path;
  const children = findNode(tree, doc.path)?.children ?? [];

  const navigateTo = (href: string) => (e: React.MouseEvent) => {
    if (!handleAsRoute(e as React.MouseEvent<HTMLAnchorElement>)) return;
    navigate(href);
  };

  const neighbour = (
    node: DocsTreeNode<DocsNavItem>,
    label: string,
    align: 'left' | 'right'
  ) => {
    const href = localizePath(docsUrl(node.path));
    return (
      <a
        href={href}
        onClick={navigateTo(href)}
        className={cn(
          'flex flex-1 flex-col gap-1 rounded-lg border border-border/40 p-4 transition hover:border-border',
          align === 'right' && 'items-end text-right'
        )}
      >
        <span className="flex items-center gap-1 text-xs tracking-wide text-muted-foreground uppercase">
          {align === 'left' && (
            <ChevronLeftIcon className="size-3" aria-hidden="true" />
          )}
          {label}
          {align === 'right' && (
            <ChevronRightIcon className="size-3" aria-hidden="true" />
          )}
        </span>
        <span className="font-medium text-core-headline">{node.title}</span>
      </a>
    );
  };

  const sectionCard = (node: DocsTreeNode<DocsNavItem>) => {
    const href = localizePath(docsUrl(node.path));
    return (
      <Card key={node.id}>
        <CardHeader>
          <CardTitle>
            <a
              href={href}
              onClick={navigateTo(href)}
              className="text-core-headline hover:text-core-link"
            >
              {node.title}
            </a>
          </CardTitle>
        </CardHeader>
        {node.children.length > 0 && (
          <CardContent>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {node.children.slice(0, CARD_GRANDCHILDREN).map((child) => (
                <li key={child.id}>{child.title}</li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>
    );
  };

  return (
    <div className="px-4 py-8 sm:px-8 lg:px-12">
      <div className="xl:flex xl:gap-10">
        <div className="max-w-3xl min-w-0 flex-1">
          {headings.length > 0 && (
            <div className="mb-6 xl:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    {t(locale, 'docs.onThisPage')}
                    <ChevronDownIcon className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {headings.map((heading) => (
                    <DropdownMenuItem
                      key={heading.id}
                      asChild
                      className={cn(heading.level === 3 && 'pl-6')}
                    >
                      <a href={`#${heading.id}`}>{heading.text}</a>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          <article>
            <h1 className="text-3xl font-bold tracking-tight text-core-headline lg:text-4xl">
              {doc.title}
            </h1>

            {doc.content && (
              <RichText
                className="mt-8"
                data={doc.content}
                headingAnchors
                variant="docs"
              />
            )}
          </article>

          {children.length > 0 && (
            <section className="mt-12">
              <h2 className="mb-4 text-xl font-semibold text-core-headline">
                {t(locale, 'docs.inThisSection')}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {children.map(sectionCard)}
              </div>
            </section>
          )}

          {sourcePath && (
            <p className="mt-12 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/40 pt-6 text-sm text-muted-foreground">
              <span>
                {t(locale, 'docs.lastUpdated', {
                  date: formatPostDate(
                    doc.source?.committedAt ?? doc.updatedAt,
                    locale
                  )
                })}
              </span>
              <a
                href={repoBlobUrl(sourcePath, doc.source?.commit || 'main')}
                target="_blank"
                rel="noreferrer"
                className="text-core-link hover:underline"
              >
                {t(locale, 'docs.viewSource')}
              </a>
            </p>
          )}

          {(previous || next) && (
            <div className="mt-8 flex flex-col gap-4 sm:flex-row">
              {previous ? (
                neighbour(previous, t(locale, 'docs.previous'), 'left')
              ) : (
                <span className="hidden flex-1 sm:block" />
              )}
              {next && neighbour(next, t(locale, 'docs.next'), 'right')}
            </div>
          )}
        </div>

        {headings.length > 0 && (
          <nav
            aria-label={t(locale, 'docs.onThisPage')}
            className="sticky top-20 hidden max-h-docs-sticky w-docs-toc shrink-0 self-start overflow-y-auto pb-8 xl:block"
          >
            <p className="mb-3 text-sm font-semibold text-core-headline">
              {t(locale, 'docs.onThisPage')}
            </p>
            <ul className="space-y-1.5">
              {headings.map((heading) => {
                const current = heading.id === activeId;
                return (
                  <li
                    key={heading.id}
                    className={cn(heading.level === 3 && 'ml-3')}
                  >
                    <a
                      href={`#${heading.id}`}
                      aria-current={current ? 'location' : undefined}
                      className={cn(
                        'text-sm transition-colors hover:text-core-headline',
                        current
                          ? 'font-medium text-core-link'
                          : 'text-muted-foreground'
                      )}
                    >
                      {heading.text}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </div>
    </div>
  );
}
