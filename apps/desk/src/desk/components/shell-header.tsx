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
import {
  AGENT_TAB_TITLE,
  type AgentTab,
  type AgentTarget,
  PAGE_TARGET,
  QUEUE_TAB_TITLE,
  type QueueTab,
  type QueueTarget,
  SITES_TAB_TITLE,
  type SitesTab,
  type SitesTarget,
  type View,
  hashOfAgent,
  hashOfQueue,
  hashOfSites
} from '../state';
import { busy } from '../view/controls';
import { PAGE_TITLE, pageOf } from '../view/nav';

type Props = {
  m: Model;
  view: View;
  /** The tab and pane the Queue page shows */
  queue: QueueTarget;
  /** The tab and pane the Sites page shows */
  sites: SitesTarget;
  /** The tab and pane the Agent page shows, with what the pane's crumb says */
  agent: AgentTarget & { label?: string };
  onQueue: (tab: QueueTab) => void;
  onSites: (tab: SitesTab) => void;
  onAgent: (tab: AgentTab) => void;
  onSearch: () => void;
  onRefresh: () => void;
  onPause: (kind: 'pause' | 'resume') => void;
};

/** The last crumb, a run's label, a ticket or a site key: one line, cut short on a phone */
const LAST = 'min-w-0 truncate font-mono';

/** The header: the sidebar trigger, where you are, the search, Refresh and Pause queue */
export const ShellHeader = ({
  m,
  view,
  queue,
  sites,
  agent,
  onQueue,
  onSites,
  onAgent,
  onSearch,
  onRefresh,
  onPause
}: Props) => {
  const paused = m.limits.paused;
  const kind = paused ? 'resume' : 'pause';
  const c = m.controls;
  const Icon = paused ? Play : Pause;
  return (
    <header className="bg-background pt-safe sticky top-0 z-30 flex shrink-0 items-center gap-2 border-b px-3 md:px-6">
      <div className="flex h-14 min-w-0 flex-1 items-center gap-2">
        <SidebarTrigger />
        <Separator orientation="vertical" className="h-4" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {PAGE_TARGET[view].surface === 'agent' ? (
              <>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    href="#/agent"
                    onClick={(e) => {
                      e.preventDefault();
                      onAgent('session');
                    }}
                  >
                    {PAGE_TITLE.agent}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {agent.id ? (
                    <BreadcrumbLink
                      href={`#${hashOfAgent({ tab: agent.tab, id: null })}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onAgent(agent.tab);
                      }}
                    >
                      {AGENT_TAB_TITLE[agent.tab]}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>
                      {AGENT_TAB_TITLE[agent.tab]}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
                {agent.id ? (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem className="min-w-0">
                      <BreadcrumbPage
                        className={LAST}
                        title={agent.label ?? agent.id}
                      >
                        {agent.label ?? agent.id}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : null}
              </>
            ) : PAGE_TARGET[view].surface === 'queue' ? (
              <>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    href="#/queue"
                    onClick={(e) => {
                      e.preventDefault();
                      onQueue('all');
                    }}
                  >
                    {PAGE_TITLE.queue}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {queue.ticket ? (
                    <BreadcrumbLink
                      href={`#${hashOfQueue({ tab: queue.tab, ticket: null })}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onQueue(queue.tab);
                      }}
                    >
                      {QUEUE_TAB_TITLE[queue.tab]}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>
                      {QUEUE_TAB_TITLE[queue.tab]}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
                {queue.ticket ? (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem className="min-w-0">
                      <BreadcrumbPage className={LAST} title={queue.ticket}>
                        {queue.ticket}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : null}
              </>
            ) : PAGE_TARGET[view].surface === 'sites' ? (
              <>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    href="#/sites"
                    onClick={(e) => {
                      e.preventDefault();
                      onSites('sites');
                    }}
                  >
                    {PAGE_TITLE.sites}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {sites.key ? (
                    <BreadcrumbLink
                      href={`#${hashOfSites({ tab: sites.tab, key: null })}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onSites(sites.tab);
                      }}
                    >
                      {SITES_TAB_TITLE[sites.tab]}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>
                      {SITES_TAB_TITLE[sites.tab]}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
                {sites.key ? (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem className="min-w-0">
                      <BreadcrumbPage className={LAST} title={sites.key}>
                        {sites.key}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : null}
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
            className="text-muted-foreground hidden w-60 justify-start text-sm font-normal md:inline-flex"
            aria-label="Search tickets, sites…"
            onClick={onSearch}
          >
            <Search />
            Search tickets, sites…
            <Kbd className="ml-auto font-mono text-xs">⌘K</Kbd>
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
