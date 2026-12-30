// @vitest-environment jsdom
import {
  Table,
  TableBody,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type DeskColumn, cells, heads } from './desk-table';
import { HIDE_BELOW } from './hide-below';

type Row = { id: string; tone: string };

const cols: DeskColumn<Row>[] = [
  { key: 'id', label: 'Id', cell: (r) => r.id },
  {
    key: 'tone',
    label: 'Tone',
    hideBelow: '3xl',
    headClassName: 'w-20',
    cellClassName: (r) => `text-${r.tone}`,
    cellProps: (r) => ({ 'data-tone': r.tone }),
    cell: (r) => r.tone
  }
];

const rows: Row[] = [
  { id: 'a', tone: 'ok' },
  { id: 'b', tone: 'bad' }
];

const table = () =>
  render(
    <Table>
      <TableHeader>
        <TableRow>{heads(cols)}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>{cells(cols, r)}</TableRow>
        ))}
      </TableBody>
    </Table>
  ).container;

describe('heads and cells', () => {
  it('gives a hidden column the same class on its head and every cell', () => {
    const c = table();
    const head = c.querySelectorAll('thead th')[1];
    expect(head.className).toContain(HIDE_BELOW['3xl']);
    expect(head.className).toContain('w-20');
    for (const row of c.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      expect(row.cells[1].className).toContain(HIDE_BELOW['3xl']);
    }
  });

  it('adds no hidden class to a column without hideBelow', () => {
    const c = table();
    expect(c.querySelectorAll('thead th')[0].className).not.toContain('hidden');
    for (const row of c.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      expect(row.cells[0].className).not.toContain('hidden');
    }
  });

  it('renders each cell with its own row class and props', () => {
    const c = table();
    const [a, b] = c.querySelectorAll<HTMLTableRowElement>('tbody tr');
    expect(a.cells[1].className).toContain('text-ok');
    expect(b.cells[1].className).toContain('text-bad');
    expect(b.cells[1].getAttribute('data-tone')).toBe('bad');
    expect(a.textContent).toBe('aok');
  });
});
