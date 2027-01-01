import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle
} from '@codeware/shared/ui/shadcn/components/drawer';
import { Separator } from '@codeware/shared/ui/shadcn/components/separator';
import { cva } from 'class-variance-authority';
import { Settings, X } from 'lucide-react';
import { useRef } from 'react';
import { flushSync } from 'react-dom';

import type { Model } from '../model';
import type { Connection, View } from '../state';
import {
  type NavCount,
  PAGE_TITLE,
  type Page,
  sidebarPages
} from '../view/nav';

import { DeskFooter } from './desk-footer';
import { PAGE_ICON } from './nav-icons';

const count = cva(
  'ml-auto flex h-6 min-w-6 items-center justify-center rounded-full px-2 font-mono text-xs font-semibold',
  {
    variants: {
      tone: {
        warn: 'bg-warn/15 text-warn-text',
        bad: 'bg-bad/15 text-bad-text',
        muted: 'bg-muted text-muted-foreground'
      }
    }
  }
);

const row = cva(
  'h-auto min-h-12 w-full justify-start gap-3 rounded-lg px-3 text-base font-normal',
  {
    variants: {
      active: { true: 'bg-accent', false: '' }
    },
    defaultVariants: { active: false }
  }
);

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  m: Model;
  view: View;
  counts: Partial<Record<Page, NavCount>>;
  connection: Connection;
  /** What is said under the connection line: Updated 14:02 while not live; empty when there is nothing to add */
  fresh: string;
  onPage: (page: Page) => void;
  onSettings: () => void;
  /** Once closed: puts focus back on what opened the drawer, which a chosen page leaves alone */
  onClosed: () => void;
};

/** What More opens on a phone: the pages the bottom bar has no tab for, Settings, and the connection, in a bottom drawer */
export const MoreDrawer = ({
  open,
  onOpenChange,
  m,
  view,
  counts,
  connection,
  fresh,
  onPage,
  onSettings,
  onClosed
}: Props) => {
  // Settings opens its sheet while the drawer still animates out, so the drawer leaves the focus to it
  const toSettings = useRef(false);
  const onOpenAutoFocus = () => {
    toSettings.current = false;
  };
  // The drawer opens from the bar, not from a Radix trigger, so Radix has nothing to return focus to
  const onCloseAutoFocus = (e: Event) => {
    e.preventDefault();
    if (!toSettings.current) onClosed();
  };
  // The drawer closes before the page changes, so its focus handling comes first
  const choose = (then: () => void) => {
    flushSync(() => onOpenChange(false));
    then();
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        className="pb-safe"
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-2 pb-2">
          <DrawerTitle className="text-left text-base font-semibold">
            More
          </DrawerTitle>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 flex-none"
            onClick={() => onOpenChange(false)}
          >
            <X />
            Close
          </Button>
        </div>
        <DrawerDescription className="sr-only">
          The other pages, Settings and the connection
        </DrawerDescription>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2">
          {sidebarPages('phone', 'phone').map((page) => {
            const Icon = PAGE_ICON[page];
            const n = counts[page];
            return (
              <Button
                key={page}
                type="button"
                variant="ghost"
                className={row({ active: view === page })}
                aria-current={view === page ? 'page' : undefined}
                data-view={page}
                onClick={() => choose(() => onPage(page))}
              >
                <Icon className="size-5 text-muted-foreground" />
                {PAGE_TITLE[page]}
                {n ? (
                  <span className={count({ tone: n.tone })} data-count={page}>
                    {n.text}
                  </span>
                ) : null}
              </Button>
            );
          })}
          <Separator className="my-2" />
          <Button
            type="button"
            variant="ghost"
            className={row()}
            onClick={() => {
              toSettings.current = true;
              choose(onSettings);
            }}
          >
            <Settings className="size-5 text-muted-foreground" />
            Settings
          </Button>
          <DeskFooter
            m={m}
            connection={connection}
            fresh={fresh}
            ids={false}
            className="px-3 pt-3 pb-2"
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
};
