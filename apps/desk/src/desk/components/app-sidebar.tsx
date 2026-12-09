import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar
} from '@codeware/shared/ui/shadcn/components/sidebar';
import { cva } from 'class-variance-authority';
import { Settings } from 'lucide-react';
import { flushSync } from 'react-dom';

import { deskSha } from '../../build-info';
import { AGENT_AVATAR, GH_COMMIT } from '../constants';
import type { Model } from '../model';
import { type Connection, PAGES, type View } from '../state';
import { type NavCount, PAGE_TITLE, type Page, pageOf } from '../view/nav';

import { PAGE_ICON } from './nav-icons';
import { ConnectionLine } from './status';

const badge = cva('', {
  variants: {
    tone: {
      warn: 'bg-warn/15 text-warn-text',
      bad: 'bg-bad/15 text-bad-text',
      muted: 'text-muted-foreground'
    }
  }
});

type Props = {
  m: Model;
  view: View;
  counts: Partial<Record<Page, NavCount>>;
  connection: Connection;
  /** What the sidebar says under the connection line: Refreshing…, Updated 14:02 while not live; empty when there is nothing to add */
  fresh: string;
  onPage: (page: Page) => void;
  onSettings: () => void;
};

/** The sidebar: the pages with their counts, Settings, and the connection */
export const AppSidebar = ({
  m,
  view,
  counts,
  connection,
  fresh,
  onPage,
  onSettings
}: Props) => {
  const { setOpenMobile } = useSidebar();
  const current = pageOf(view);
  const desk = deskSha();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-10 items-center gap-2.5 px-1">
          <div className="bg-primary text-primary-foreground flex size-7 flex-none items-center justify-center rounded-lg font-mono text-xs font-bold">
            C
          </div>
          <div className="sidebar-icon:hidden flex min-w-0 flex-col leading-tight">
            <span className="truncate text-sm font-semibold">CDWR Desk</span>
            <span className="text-muted-foreground truncate text-xs">
              cdwr · production
            </span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {PAGES.map((page) => {
                const Icon = PAGE_ICON[page];
                const count = counts[page];
                return (
                  <SidebarMenuItem key={page}>
                    <SidebarMenuButton
                      isActive={current === page}
                      aria-current={current === page ? 'page' : undefined}
                      tooltip={PAGE_TITLE[page]}
                      data-view={page}
                      onClick={() => {
                        // The phone's sheet closes before the page changes, so its focus restore comes first
                        flushSync(() => setOpenMobile(false));
                        onPage(page);
                      }}
                    >
                      <Icon />
                      <span>{PAGE_TITLE[page]}</span>
                    </SidebarMenuButton>
                    {count ? (
                      <SidebarMenuBadge
                        className={badge({ tone: count.tone })}
                        data-count={page}
                      >
                        {count.text}
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              id="settings"
              tooltip="Settings"
              onClick={() => {
                // As for a page: the phone's sheet closes first, or it stays open under Settings
                flushSync(() => setOpenMobile(false));
                onSettings();
              }}
            >
              <Settings />
              <span>Settings</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="sidebar-icon:hidden flex flex-col gap-1 px-2">
          <div
            id="status"
            className="flex min-w-0 flex-wrap items-center gap-x-2"
            aria-live="polite"
          >
            <ConnectionLine m={m} connection={connection} />
          </div>
          {fresh ? (
            <span id="fresh" className="text-muted-foreground truncate text-xs">
              {fresh}
            </span>
          ) : null}
          <div
            id="version"
            className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 text-xs"
          >
            {desk ? (
              <a
                className="hover:text-foreground font-mono underline-offset-2 hover:underline"
                href={GH_COMMIT + desk}
                target="_blank"
                rel="noopener noreferrer"
              >
                desk {desk.slice(0, 7)}
              </a>
            ) : (
              <span>local build</span>
            )}
            {m.deskBehind ? (
              <span
                className="inline-flex items-center gap-1.5"
                title={`main has ${m.deskBehind.main}`}
              >
                <i
                  className="bg-warn size-2 flex-none rounded-full"
                  aria-hidden="true"
                ></i>
                <span className="text-warn-text">update available</span>
              </span>
            ) : null}
          </div>
          <a
            className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs"
            href="https://github.com/apps/codeware-agent"
            target="_blank"
            rel="noreferrer"
            title="Commits, pull requests and review replies are made as this GitHub App"
          >
            <img
              className="size-4 flex-none rounded-full"
              src={AGENT_AVATAR}
              alt=""
            />
            <span className="truncate">on GitHub as codeware-agent[bot]</span>
          </a>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
};
