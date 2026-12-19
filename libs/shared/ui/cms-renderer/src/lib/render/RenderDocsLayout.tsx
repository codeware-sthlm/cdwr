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
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  useSidebar
} from '@codeware/shared/ui/shadcn/components/sidebar';
// The browser-safe entry; the package root reads the file system
import {
  type DocsTreeNode,
  docsBreadcrumbs,
  docsUrl
} from '@codeware/shared/util/docs/navigation';
import { t } from '@codeware/shared/util/i18n';
import { ChevronRightIcon, MenuIcon } from 'lucide-react';
import { Fragment, useState } from 'react';

import { usePayload } from '../providers/PayloadProvider';
import { ColorSchemeSwitch } from '../theme/ColorSchemeSwitch';
import { LocaleSelect } from '../theme/LocaleSelect';
import { handleAsRoute } from '../utils/internal-link';

import type { DocsNavItem } from './RenderDocsPage';

type DocsNode = DocsTreeNode<DocsNavItem>;

type RenderDocsLayoutProps = {
  /** A bar above the docs header, such as a demo notice */
  banner?: React.ReactNode;
  /**
   * Every doc the visitor may read, nested by parent
   * (`buildDocsTree` from `@codeware/shared/util/docs/navigation`).
   */
  tree: Array<DocsTreeNode<DocsNavItem>>;
  /**
   * A search of the docs, such as the app's search dialog.
   * `field` goes in the sidebar, `icon` in the phone header.
   *
   * Nodes rather than a render function, so a server layout can pass them
   */
  search?: { field: React.ReactNode; icon: React.ReactNode };
  children: React.ReactNode;
};

const DOCS_PREFIX = '/docs/';

/** The doc path of a page path, empty on the docs landing */
const docPathOf = (pathname: string): string =>
  pathname.startsWith(DOCS_PREFIX)
    ? pathname.slice(DOCS_PREFIX.length).replace(/\/+$/, '')
    : '';

const containsPath = (node: DocsNode, path: string): boolean =>
  node.path === path ||
  node.children.some((child) => containsPath(child, path));

type Overrides = { path: string; open: Record<string, boolean> };

function DocsLayoutBody({
  banner,
  tree,
  search,
  children
}: RenderDocsLayoutProps) {
  const { getCurrentPath, locale, localizePath, navigate } = usePayload();
  const { isMobile, setOpenMobile, toggleSidebar } = useSidebar();

  const currentPath = docPathOf(getCurrentPath());
  const breadcrumbs = docsBreadcrumbs(tree, currentPath);
  const docsHref = localizePath('/docs');

  // What the visitor folded or unfolded holds until the next page, which
  // opens the section it is in again
  const [overrides, setOverrides] = useState<Overrides>({
    path: currentPath,
    open: {}
  });
  const userOpen = overrides.path === currentPath ? overrides.open : {};

  const go = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!handleAsRoute(e)) return;
    navigate(href);
    setOpenMobile(false);
  };

  const renderLink = (node: DocsNode) => {
    const href = localizePath(docsUrl(node.path));
    return (
      <a
        href={href}
        aria-current={node.path === currentPath ? 'page' : undefined}
        onClick={go(href)}
      >
        {node.title}
      </a>
    );
  };

  const renderItems = (nodes: Array<DocsNode>, nested: boolean) => {
    const List = nested ? SidebarMenuSub : SidebarMenu;
    const Item = nested ? SidebarMenuSubItem : SidebarMenuItem;
    const MenuButton = nested ? SidebarMenuSubButton : SidebarMenuButton;

    return (
      <List>
        {nodes.map((node) => {
          const current = node.path === currentPath;
          return (
            <Item key={node.id}>
              <MenuButton
                asChild
                isActive={current}
                // The base styles match the attribute's presence, so it is
                // left out of the pages that are not the current one
                data-active={current ? 'true' : undefined}
                className="data-[active=true]:bg-core-link/10! data-[active=true]:font-medium data-[active=true]:text-core-link!"
              >
                {renderLink(node)}
              </MenuButton>
              {node.children.length > 0 && renderItems(node.children, true)}
            </Item>
          );
        })}
      </List>
    );
  };

  const renderGroup = (node: DocsNode) => {
    const id = String(node.id);
    const open = userOpen[id] ?? containsPath(node, currentPath);
    const href = localizePath(docsUrl(node.path));

    return (
      <Collapsible
        key={node.id}
        open={open}
        onOpenChange={(next) =>
          setOverrides((previous) => ({
            path: currentPath,
            open: {
              ...(previous.path === currentPath ? previous.open : {}),
              [id]: next
            }
          }))
        }
        className="group/collapsible"
      >
        <SidebarGroup>
          <div className="flex items-center">
            <SidebarGroupLabel
              asChild
              className="flex-1 text-sm font-medium text-sidebar-foreground aria-[current=page]:text-core-link!"
            >
              <a
                href={href}
                aria-current={node.path === currentPath ? 'page' : undefined}
                onClick={go(href)}
              >
                {node.title}
              </a>
            </SidebarGroupLabel>
            {node.children.length > 0 && (
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(locale, 'docs.toggleSection', {
                    title: node.title
                  })}
                >
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="transition-transform group-data-[state=open]/collapsible:rotate-90"
                  />
                </Button>
              </CollapsibleTrigger>
            )}
          </div>
          {node.children.length > 0 && (
            <CollapsibleContent>
              <SidebarGroupContent>
                {renderItems(node.children, false)}
              </SidebarGroupContent>
            </CollapsibleContent>
          )}
        </SidebarGroup>
      </Collapsible>
    );
  };

  return (
    <>
      <Sidebar
        collapsible="offcanvas"
        mobileTitle={t(locale, 'docs.title')}
        mobileDescription={t(locale, 'navigation.title')}
      >
        <SidebarHeader>
          <a
            href={docsHref}
            onClick={go(docsHref)}
            className="px-2 py-1 text-lg font-semibold text-core-headline"
          >
            {t(locale, 'docs.title')}
          </a>
          {/* On a phone the header's icon searches; one in the sheet would
              open a second dialog and leave the sheet over the result */}
          {!isMobile && search?.field}
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label={t(locale, 'navigation.title')}>
            {tree.map(renderGroup)}
          </nav>
        </SidebarContent>
      </Sidebar>

      <SidebarInset className="min-w-0">
        {/* In the page column: the sidebar is fixed to the viewport's full
            height, so a banner above it would slide under its top */}
        {banner}
        <header className="sticky top-0 z-10 hidden h-14 items-center justify-between gap-4 border-b bg-background px-6 md:flex">
          <Breadcrumb aria-label={t(locale, 'docs.breadcrumb')}>
            <BreadcrumbList>
              {breadcrumbs.length === 0 ? (
                <BreadcrumbItem>
                  <BreadcrumbPage>{t(locale, 'docs.title')}</BreadcrumbPage>
                </BreadcrumbItem>
              ) : (
                <>
                  <BreadcrumbItem>
                    <BreadcrumbLink href={docsHref} onClick={go(docsHref)}>
                      {t(locale, 'docs.title')}
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  {breadcrumbs.map((node, index) => {
                    const last = index === breadcrumbs.length - 1;
                    const href = localizePath(docsUrl(node.path));
                    return (
                      <Fragment key={node.id}>
                        <BreadcrumbItem>
                          {last ? (
                            <BreadcrumbPage>{node.title}</BreadcrumbPage>
                          ) : (
                            <BreadcrumbLink href={href} onClick={go(href)}>
                              {node.title}
                            </BreadcrumbLink>
                          )}
                        </BreadcrumbItem>
                        {!last && <BreadcrumbSeparator />}
                      </Fragment>
                    );
                  })}
                </>
              )}
            </BreadcrumbList>
          </Breadcrumb>
          <div className="flex items-center gap-2">
            <ColorSchemeSwitch />
            <LocaleSelect />
            <a
              href={localizePath('/')}
              className="text-sm text-muted-foreground transition-colors hover:text-core-headline"
            >
              {t(locale, 'docs.backToSite')}
            </a>
          </div>
        </header>

        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-4 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t(locale, 'docs.menu')}
            onClick={toggleSidebar}
          >
            <MenuIcon aria-hidden="true" />
          </Button>
          <span className="flex-1 font-semibold text-core-headline">
            {t(locale, 'docs.title')}
          </span>
          {search?.icon}
          <ColorSchemeSwitch />
        </header>

        {children}
      </SidebarInset>
    </>
  );
}

/**
 * The docs' own chrome: a collapsible sidebar of the docs tree, and a header
 * with breadcrumbs and the site controls, in place of the site's header and
 * footer.
 *
 * The sidebar becomes a sheet on a phone, opened from the header.
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching the docs the visitor may read and nesting them into `tree`
 * - Providing PayloadProvider context
 */
export function RenderDocsLayout({
  banner,
  tree,
  search,
  children
}: RenderDocsLayoutProps) {
  return (
    // The sidebar's own 16rem width is the docs' navigation width
    <SidebarProvider>
      <DocsLayoutBody banner={banner} tree={tree} search={search}>
        {children}
      </DocsLayoutBody>
    </SidebarProvider>
  );
}
