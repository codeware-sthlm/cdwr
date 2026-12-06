import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { useSidebar } from '@codeware/shared/ui/shadcn/components/sidebar';
import { cva } from 'class-variance-authority';
import { Ellipsis } from 'lucide-react';

import type { View } from '../state';
import { type NavCount, PAGE_TITLE, type Page, pageOf } from '../view/nav';

import { PAGE_ICON } from './nav-icons';

const tab = cva(
  'relative h-16 flex-1 flex-col gap-1 rounded-none text-xs font-medium',
  {
    variants: {
      active: {
        true: 'text-foreground',
        false: 'text-muted-foreground'
      }
    }
  }
);

/** The tabs under the content on a phone */
const TABS = ['overview', 'needs', 'queue', 'sites'] as const satisfies Page[];

type Props = {
  view: View;
  counts: Partial<Record<Page, NavCount>>;
  onPage: (page: Page) => void;
};

/** The phone's bottom bar: four pages and More, which opens the sidebar */
export const BottomBar = ({ view, counts, onPage }: Props) => {
  const { setOpenMobile } = useSidebar();
  const current = pageOf(view);
  const needs = counts.needs;
  return (
    <nav
      aria-label="Sections"
      className="bg-background pb-safe fixed inset-x-0 bottom-0 z-30 flex border-t md:hidden"
    >
      {TABS.map((page) => {
        const Icon = PAGE_ICON[page];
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
            {page === 'needs' && needs ? (
              <span
                className="bg-warn text-background absolute top-1.5 left-1/2 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-xs font-semibold"
                data-count="needs"
              >
                {needs.text}
              </span>
            ) : null}
          </Button>
        );
      })}
      <Button
        type="button"
        variant="ghost"
        className={tab({ active: false })}
        data-tab="more"
        onClick={() => setOpenMobile(true)}
      >
        <Ellipsis className="size-4.5" />
        More
      </Button>
    </nav>
  );
};
