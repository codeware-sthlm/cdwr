import {
  TableCell,
  TableHead,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent, ReactNode, TdHTMLAttributes } from 'react';

import { HIDE_BELOW, type HideBelow } from './hide-below';

// A desk table column, declared once: its head and its cells come from the same entry, so the
// breakpoint it hides below can't differ between them. The table keeps its own rows.
export type DeskColumn<R> = {
  key: string;
  label: ReactNode;
  hideBelow?: HideBelow;
  headClassName?: string;
  cellClassName?: string | ((row: R) => string);
  // The class goes in cellClassName, so the hide class is joined to it
  cellProps?: (row: R) => Omit<
    TdHTMLAttributes<HTMLTableCellElement>,
    'className' | 'children'
  > & {
    [data: `data-${string}`]: string;
  };
  cell: (row: R) => ReactNode;
};

const hideClass = (hideBelow?: HideBelow) =>
  hideBelow ? HIDE_BELOW[hideBelow] : undefined;

export function heads<R>(cols: readonly DeskColumn<R>[]) {
  return cols.map((col) => (
    <TableHead
      key={col.key}
      className={cn(col.headClassName, hideClass(col.hideBelow))}
    >
      {col.label}
    </TableHead>
  ));
}

export function cells<R>(cols: readonly DeskColumn<R>[], row: R) {
  return cols.map((col) => (
    <TableCell
      key={col.key}
      {...col.cellProps?.(row)}
      className={cn(
        typeof col.cellClassName === 'function'
          ? col.cellClassName(row)
          : col.cellClassName,
        hideClass(col.hideBelow)
      )}
    >
      {col.cell(row)}
    </TableCell>
  ));
}

/** A row that opens its pane on a click, Enter or Space */
export const OpenRow = ({
  id,
  rowId = `agent-row-${id}`,
  selected,
  onSelect,
  data,
  children
}: {
  id: string;
  /** The row's DOM id, which the pane gives focus back to; the Agent page's by default */
  rowId?: string;
  selected: boolean;
  onSelect: (id: string) => void;
  data: Record<string, string>;
  children: ReactNode;
}) => {
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(id);
    }
  };
  return (
    <TableRow
      id={rowId}
      tabIndex={0}
      className="cursor-pointer"
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(id)}
      onKeyDown={key}
      {...data}
    >
      {children}
    </TableRow>
  );
};
