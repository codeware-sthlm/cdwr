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

import type { Model } from '../model';
import type { Connection, View } from '../state';
import {
  type NavCount,
  PAGE_TITLE,
  type Page,
  barOf,
  sidebarPages
} from '../view/nav';

import { BrandMark } from './brand-mark';
import { DeskFooter } from './desk-footer';
import { PAGE_ICON } from './nav-icons';
import { PHONE, useMedia } from './sheet';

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
  /** What the sidebar says under the connection line: Updated 14:02 while not live; empty when there is nothing to add */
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
  const { setOpenMobile, isMobile } = useSidebar();
  const phone = useMedia(PHONE);
  const current = view;
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-10 items-center gap-2.5 px-1">
          <BrandMark className="size-7 rounded-lg" />
          <div className="flex min-w-0 flex-col leading-tight sidebar-icon:hidden">
            <span className="truncate text-sm font-semibold">CDWR Desk</span>
            <span className="truncate text-xs text-muted-foreground">
              cdwr · production
            </span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {sidebarPages(
                phone ? 'phone' : 'desktop',
                barOf(phone, isMobile)
              ).map((page) => {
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
        <DeskFooter
          m={m}
          connection={connection}
          fresh={fresh}
          className="px-2 sidebar-icon:hidden"
        />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
};
