'use client';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from '@codeware/shared/ui/shadcn/components/breadcrumb';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger
} from '@codeware/shared/ui/shadcn/components/sheet';
// The browser-safe entry; the package root reads the file system
import {
  type DocsTreeNode,
  docsBreadcrumbs,
  docsNeighbours,
  docsUrl,
  repoBlobUrl,
  tocHeadings
} from '@codeware/shared/util/docs/navigation';
import { t } from '@codeware/shared/util/i18n';
import type { Doc } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import { ChevronLeftIcon, ChevronRightIcon, MenuIcon } from 'lucide-react';
import { Fragment, useState } from 'react';

import { RichText } from '../blocks/RichText';
import { ContainerOuter } from '../layout/Container';
import { usePayload } from '../providers/PayloadProvider';
import { handleAsRoute } from '../utils/internal-link';
import { formatPostDate } from '../utils/post-date';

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
  /**
   * A search of the docs, such as the app's search dialog.
   * Shown above the navigation, in the sidebar and above the menu button.
   */
  search?: React.ReactNode;
};

const DocsNav = ({
  tree,
  currentPath,
  onNavigate
}: {
  tree: Array<DocsTreeNode<DocsNavItem>>;
  currentPath: string;
  onNavigate?: () => void;
}) => {
  const { localizePath, navigate } = usePayload();

  const renderNodes = (
    nodes: Array<DocsTreeNode<DocsNavItem>>,
    nested: boolean
  ) => (
    <ul className={cn('space-y-1', nested && 'mt-1 ml-3 border-l pl-3')}>
      {nodes.map((node) => {
        const href = localizePath(docsUrl(node.path));
        const current = node.path === currentPath;

        return (
          <li key={node.id}>
            <a
              href={href}
              aria-current={current ? 'page' : undefined}
              onClick={(e) => {
                if (!handleAsRoute(e)) return;
                navigate(href);
                onNavigate?.();
              }}
              className={cn(
                'block rounded-md px-2 py-1 text-sm transition-colors hover:text-core-headline',
                current
                  ? 'bg-muted font-medium text-core-headline'
                  : 'text-muted-foreground'
              )}
            >
              {node.title}
            </a>
            {node.children.length > 0 && renderNodes(node.children, true)}
          </li>
        );
      })}
    </ul>
  );

  return renderNodes(tree, false);
};

/**
 * Framework-agnostic docs page renderer.
 *
 * Renders a doc with:
 * - A navigation of all docs, in a sidebar from `lg` and in a sheet below
 * - Breadcrumbs, the title and the rich text content with heading anchors
 * - An "On this page" table of contents from `xl`
 * - Previous and next links and, for an imported doc, where it comes from
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching the doc by path and the docs to nest into `tree`
 * - Handling 404 cases (if the doc is null/undefined)
 * - Providing PayloadProvider context
 */
export function RenderDocsPage({ doc, tree, search }: RenderDocsPageProps) {
  const { locale, localizePath, navigate } = usePayload();
  const [menuOpen, setMenuOpen] = useState(false);

  const breadcrumbs = docsBreadcrumbs(tree, doc.path);
  const { previous, next } = docsNeighbours(tree, doc.path);
  const headings = tocHeadings(doc.content);
  const sourcePath = doc.source?.path;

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

  return (
    <ContainerOuter className="mt-8 sm:mt-16">
      <div className="px-4 sm:px-8 lg:px-12">
        <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[14rem_minmax(0,1fr)_13rem]">
          <nav
            aria-label={t(locale, 'navigation.title')}
            className="sticky top-24 hidden max-h-[calc(100vh-7rem)] self-start overflow-y-auto pb-8 lg:block"
          >
            {search && <div className="mb-4">{search}</div>}
            <DocsNav tree={tree} currentPath={doc.path} />
          </nav>

          <div className="min-w-0">
            {/* Outside the sheet so the dialog stays open while the menu closes */}
            {search && <div className="mb-4 lg:hidden">{search}</div>}
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" className="mb-6 lg:hidden">
                  <MenuIcon className="size-4" aria-hidden="true" />
                  {t(locale, 'docs.menu')}
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                size="md"
                className="overflow-y-auto"
                closeLabel={t(locale, 'dialog.close')}
              >
                <SheetHeader className="p-6">
                  <SheetTitle className="text-xl font-semibold">
                    {t(locale, 'docs.menu')}
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    {t(locale, 'navigation.title')}
                  </SheetDescription>
                </SheetHeader>
                <nav
                  aria-label={t(locale, 'navigation.title')}
                  className="px-6 pb-8"
                >
                  <DocsNav
                    tree={tree}
                    currentPath={doc.path}
                    onNavigate={() => setMenuOpen(false)}
                  />
                </nav>
              </SheetContent>
            </Sheet>

            <article>
              {breadcrumbs.length > 0 && (
                <Breadcrumb aria-label={t(locale, 'docs.breadcrumb')}>
                  <BreadcrumbList>
                    {breadcrumbs.map((node, index) => {
                      const last = index === breadcrumbs.length - 1;
                      const href = localizePath(docsUrl(node.path));
                      return (
                        <Fragment key={node.id}>
                          <BreadcrumbItem>
                            {last ? (
                              <BreadcrumbPage>{node.title}</BreadcrumbPage>
                            ) : (
                              <BreadcrumbLink
                                href={href}
                                onClick={navigateTo(href)}
                              >
                                {node.title}
                              </BreadcrumbLink>
                            )}
                          </BreadcrumbItem>
                          {!last && <BreadcrumbSeparator />}
                        </Fragment>
                      );
                    })}
                  </BreadcrumbList>
                </Breadcrumb>
              )}

              <h1 className="mt-6 text-4xl font-bold tracking-tight text-core-headline sm:text-5xl">
                {doc.title}
              </h1>

              {doc.content && (
                <RichText className="mt-8" data={doc.content} headingAnchors />
              )}
            </article>

            {sourcePath && (
              <p className="mt-12 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/40 pt-6 text-sm text-muted-foreground">
                <span>
                  {t(locale, 'docs.lastUpdated', {
                    date: formatPostDate(doc.updatedAt, locale)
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
              className="sticky top-24 hidden max-h-[calc(100vh-7rem)] self-start overflow-y-auto pb-8 xl:block"
            >
              <p className="mb-3 text-sm font-semibold text-core-headline">
                {t(locale, 'docs.onThisPage')}
              </p>
              <ul className="space-y-1.5">
                {headings.map((heading) => (
                  <li
                    key={heading.id}
                    className={cn(heading.level === 3 && 'ml-3')}
                  >
                    <a
                      href={`#${heading.id}`}
                      className="text-sm text-muted-foreground transition-colors hover:text-core-headline"
                    >
                      {heading.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </div>
    </ContainerOuter>
  );
}
