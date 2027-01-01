import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { useSidebar } from '@codeware/shared/ui/shadcn/components/sidebar';
import { cva } from 'class-variance-authority';
import { Ellipsis } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { Model } from '../model';
import type { Connection, View } from '../state';
import {
  BARS,
  type NavCount,
  PAGE_TITLE,
  type Page,
  barOf,
  tabOf
} from '../view/nav';

import { MoreDrawer } from './more-drawer';
import { PAGE_ICON } from './nav-icons';
import { PHONE, useMedia } from './sheet';

const tab = cva(
  'relative h-16 flex-1 flex-col gap-1 rounded-none text-xs font-medium',
  {
    variants: {
      active: {
        true: 'text-primary after:absolute after:inset-x-4 after:top-0 after:h-0.5 after:rounded-full after:bg-primary',
        false: 'text-muted-foreground'
      }
    }
  }
);

const badge = cva(
  'absolute top-1.5 left-1/2 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-xs font-semibold',
  {
    variants: {
      tone: {
        warn: 'bg-warn text-background',
        bad: 'bg-bad text-background',
        muted: 'bg-muted text-muted-foreground'
      }
    }
  }
);

type Props = {
  m: Model;
  view: View;
  counts: Partial<Record<Page, NavCount>>;
  connection: Connection;
  /** What the drawer says under the connection line: Updated 14:02 while not live; empty when there is nothing to add */
  fresh: string;
  onPage: (page: Page) => void;
  onSettings: () => void;
};

/** The bottom bar: a phone's pages or a tablet's, each with its count, and More, which opens a phone's drawer or a tablet's sidebar */
export const BottomBar = ({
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
  const [more, setMore] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  // Leaving the phone width unmounts the drawer without closing it, so it would open again on return;
  // reaching it leaves a tablet's sheet open over the phone's bar
  useEffect(() => {
    if (phone) setOpenMobile(false);
    else setMore(false);
  }, [phone, setOpenMobile]);
  const bar = barOf(phone, isMobile);
  if (!bar) return null;
  const { tabs, needs } = BARS[bar];
  const current = tabOf(bar, view);
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-background pb-safe md:hidden"
    >
      {tabs.map((page) => {
        const Icon = PAGE_ICON[page];
        const count = counts[page];
        return (
          <Button
            key={page}
            type="button"
            variant="ghost"
            className={tab({ active: current === page })}
            aria-current={current === page ? 'page' : undefined}
            data-tab={page}
            onClick={() => onPage(page)}
          >
            <Icon className="size-4.5" />
            {PAGE_TITLE[page]}
            {count ? (
              <span
                className={badge({
                  // What waits on you keeps its warn look whatever the count says
                  tone: page === needs ? 'warn' : count.tone
                })}
                data-count={page}
              >
                {count.text}
              </span>
            ) : null}
          </Button>
        );
      })}
      <Button
        ref={moreButton}
        type="button"
        variant="ghost"
        className={tab({ active: current === 'more' || more })}
        // More opens the drawer or the sheet, so it is no page: a marker, not aria-current
        data-active={current === 'more' || more ? '' : undefined}
        data-tab="more"
        onClick={() => (bar === 'phone' ? setMore(true) : setOpenMobile(true))}
      >
        <Ellipsis className="size-4.5" />
        More
      </Button>
      {bar === 'phone' ? (
        <MoreDrawer
          open={more}
          onOpenChange={setMore}
          m={m}
          view={view}
          counts={counts}
          connection={connection}
          fresh={fresh}
          onPage={onPage}
          onSettings={onSettings}
          onClosed={() => moreButton.current?.focus()}
        />
      ) : null}
    </nav>
  );
};
