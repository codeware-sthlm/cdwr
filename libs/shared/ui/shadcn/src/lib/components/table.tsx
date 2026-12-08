'use client';

import { cn } from '@codeware/shared/util/ui';
import * as React from 'react';

type Overflow = { overflows: boolean; name: string | undefined };

/**
 * Whether the container scrolls sideways, and the name its region takes then:
 * the label, else the table's caption. Re-measured when the container or the
 * table (its rows) resize.
 */
function useOverflow(
  container: React.RefObject<HTMLDivElement | null>,
  label: string | undefined
): Overflow {
  const [overflow, setOverflow] = React.useState<Overflow>({
    overflows: false,
    name: label
  });

  React.useEffect(() => {
    const el = container.current;
    if (!el) {
      return;
    }
    const measure = () => {
      // A pixel of slack: both widths are rounded, so a fractional width can
      // read one wider than it is. A focused container stays a Tab stop, or
      // the browser would drop focus to the body.
      const overflows =
        el.scrollWidth - el.clientWidth > 1 ||
        (el === document.activeElement && el.tabIndex === 0);
      const name =
        label || el.querySelector('caption')?.textContent?.trim() || undefined;
      setOverflow((prev) =>
        prev.overflows === overflows && prev.name === name
          ? prev
          : { overflows, name }
      );
    };
    measure();
    // Focus leaving lets a container that fits drop its Tab stop
    el.addEventListener('blur', measure);
    if (typeof ResizeObserver === 'undefined') {
      return () => el.removeEventListener('blur', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const table = el.querySelector('table');
    if (table) {
      observer.observe(table);
    }
    return () => {
      el.removeEventListener('blur', measure);
      observer.disconnect();
    };
  }, [container, label]);

  return overflow;
}

/**
 * A table in a container that scrolls sideways. While it overflows, the
 * container is a Tab stop, so the keyboard can scroll it, and a named region
 * when there is a `label` or a caption.
 */
function Table({
  className,
  label,
  ...props
}: React.ComponentProps<'table'> & { label?: string }) {
  const container = React.useRef<HTMLDivElement>(null);
  const { overflows, name } = useOverflow(container, label);

  return (
    <div
      ref={container}
      data-slot="table-container"
      className="focus-visible:ring-ring/50 relative w-full overflow-x-auto outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
      {...(overflows && {
        tabIndex: 0,
        ...(name && { role: 'region', 'aria-label': name })
      })}
    >
      <table
        data-slot="table"
        className={cn('w-full caption-bottom text-sm', className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return (
    <thead
      data-slot="table-header"
      className={cn('[&_tr]:border-b', className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        'bg-muted/50 border-t font-medium [&>tr]:last:border-b-0',
        className
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors',
        className
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0',
        className
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        'p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0',
        className
      )}
      {...props}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<'caption'>) {
  return (
    <caption
      data-slot="table-caption"
      className={cn('text-muted-foreground mt-4 text-sm', className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption
};
