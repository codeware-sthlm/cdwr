import {
  TableCell,
  TableHead
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import type { ReactNode, TdHTMLAttributes } from 'react';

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
