import { TabsList } from '@codeware/shared/ui/shadcn/components/tabs';
import { cn } from '@codeware/shared/util/ui';
import { Tabs as TabsPrimitive } from 'radix-ui';
import { type ReactNode, useEffect, useRef } from 'react';

/**
 * The selected tab's body, so its trigger's aria-controls names it. Radix's own panel, as shadcn's
 * adds a text size and flex the pages don't want; Radix makes it a tab stop, so it gets the ring
 */
export const TabPanel = ({
  tab,
  className,
  keep,
  shown,
  children
}: {
  tab: string;
  className?: string;
  /** Stays mounted, hidden, while another tab shows */
  keep?: true;
  /** Whether a kept panel's tab is the selected one */
  shown?: boolean;
  children: ReactNode;
}) => (
  <TabsPrimitive.Content
    data-slot="tabs-content"
    value={tab}
    forceMount={keep}
    // Radix never hides a force-mounted panel itself
    hidden={keep ? !shown : undefined}
    className={cn(
      'rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring',
      className
    )}
  >
    {children}
  </TabsPrimitive.Content>
);

/** Scrolls the strip sideways, and only sideways, until its selected tab shows */
const showSelected = (strip: HTMLElement): void => {
  const selected = strip.querySelector('[role="tab"][data-state="active"]');
  if (!selected) return;
  const outer = strip.getBoundingClientRect();
  const inner = selected.getBoundingClientRect();
  if (inner.left < outer.left) strip.scrollLeft -= outer.left - inner.left;
  else if (inner.right > outer.right)
    strip.scrollLeft += inner.right - outer.right;
};

/** The scrolling tab list, keeping the selected tab in view on a phone, also once a closed pane shows the list again */
export const TabStrip = ({
  tab,
  children
}: {
  tab: string;
  children: ReactNode;
}) => {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    showSelected(el);
    // Hidden behind a pane, the strip loses its scroll; it resizes from nothing when it shows again.
    // The list inside resizes when a tab's count grows, which can push the selected tab out
    const resized = new ResizeObserver(() => showSelected(el));
    resized.observe(el);
    const list = el.querySelector('[role="tablist"]');
    if (list) resized.observe(list);
    return () => resized.disconnect();
  }, [tab]);
  return (
    <div ref={strip} className="max-w-full overflow-x-auto">
      <TabsList>{children}</TabsList>
    </div>
  );
};
