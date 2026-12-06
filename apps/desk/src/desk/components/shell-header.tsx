import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from '@codeware/shared/ui/shadcn/components/breadcrumb';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Kbd } from '@codeware/shared/ui/shadcn/components/kbd';
import { Separator } from '@codeware/shared/ui/shadcn/components/separator';
import { SidebarTrigger } from '@codeware/shared/ui/shadcn/components/sidebar';
import { Pause, Play, RefreshCw, Search } from 'lucide-react';

import { SEARCH_ID } from '../constants';
import type { Model } from '../model';
import type { View } from '../state';
import { busy } from '../view/controls';
import { PAGE_TITLE, type Page, pageOf } from '../view/nav';

type Props = {
  m: Model;
  view: View;
  onPage: (page: Page) => void;
  onSearch: () => void;
  onRefresh: () => void;
  onPause: (kind: 'pause' | 'resume') => void;
};

/** The header: the sidebar trigger, where you are, the search, Refresh and Pause queue */
export const ShellHeader = ({
  m,
  view,
  onPage,
  onSearch,
  onRefresh,
  onPause
}: Props) => {
  const paused = m.limits.paused;
  const kind = paused ? 'resume' : 'pause';
  const c = m.controls;
  const Icon = paused ? Play : Pause;
  return (
    <header className="bg-background sticky top-0 z-30 flex shrink-0 items-center gap-2 border-b px-3 pt-[env(safe-area-inset-top)] md:px-6">
      <div className="flex h-14 min-w-0 flex-1 items-center gap-2">
        <SidebarTrigger />
        <Separator orientation="vertical" className="h-4" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {view === 'health' ? (
              <>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    href="#/agent"
                    onClick={(e) => {
                      e.preventDefault();
                      onPage('agent');
                    }}
                  >
                    {PAGE_TITLE.agent}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>Health</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            ) : (
              <BreadcrumbItem>
                <BreadcrumbPage>{PAGE_TITLE[pageOf(view)]}</BreadcrumbPage>
              </BreadcrumbItem>
            )}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex items-center gap-2">
          <Button
            id={SEARCH_ID}
            type="button"
            variant="outline"
            className="text-muted-foreground hidden w-60 justify-start font-normal md:inline-flex"
            aria-label="Search tickets, sites…"
            onClick={onSearch}
          >
            <Search />
            Search tickets, sites…
            <Kbd className="ml-auto font-mono">⌘K</Kbd>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Search tickets"
            onClick={onSearch}
          >
            <Search />
          </Button>
          <Button
            id="refresh"
            type="button"
            variant="outline"
            size="icon"
            aria-label="Refresh"
            title="Refresh"
            onClick={onRefresh}
          >
            <RefreshCw />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="hidden md:inline-flex"
            data-cmd={kind}
            disabled={!c || m.runs === null || busy(c.states.pause)}
            title={c ? undefined : 'No control token'}
            onClick={() => onPause(kind)}
          >
            <Icon />
            {paused ? 'Resume queue' : 'Pause queue'}
          </Button>
        </div>
      </div>
    </header>
  );
};
