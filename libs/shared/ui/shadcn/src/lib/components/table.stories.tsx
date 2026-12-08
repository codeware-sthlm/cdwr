import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from './table';

const meta = {
  title: 'Shadcn/Table'
} satisfies Meta;

export default meta;

export const Demo: StoryObj = {
  render: () => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Ticket</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>COD-1</TableCell>
          <TableCell>Working</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>COD-2</TableCell>
          <TableCell>Waiting</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
};

const columns = ['Ticket', 'Status', 'Step', 'Started', 'Cost', 'Host'];

/** A table wider than its box: the container scrolls and takes a Tab stop. */
export const Overflowing: StoryObj = {
  render: () => (
    <div style={{ width: 240 }}>
      <Table label="Runs">
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>COD-1</TableCell>
            <TableCell>Working</TableCell>
            <TableCell>2 of 4</TableCell>
            <TableCell>2026-12-08 12:00</TableCell>
            <TableCell>$4.20</TableCell>
            <TableCell>agent-host</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  ),
  play: async ({ canvas }) => {
    const region = await canvas.findByRole('region', { name: 'Runs' });
    await expect(region).toHaveAttribute('tabindex', '0');
  }
};

export const FrostLight = a11yStory(Demo, 'frost', 'light');
export const FrostDark = a11yStory(Demo, 'frost', 'dark');
export const PayloadAdminLight = a11yStory(Demo, 'payload-admin', 'light');
export const PayloadAdminDark = a11yStory(Demo, 'payload-admin', 'dark');
export const SpotlightLight = a11yStory(Demo, 'spotlight', 'light');
export const SpotlightDark = a11yStory(Demo, 'spotlight', 'dark');
export const CodewareLight = a11yStory(Demo, 'codeware', 'light');
export const CodewareDark = a11yStory(Demo, 'codeware', 'dark');
export const OverflowingLight = a11yStory(Overflowing, 'codeware', 'light');
export const OverflowingDark = a11yStory(Overflowing, 'codeware', 'dark');
