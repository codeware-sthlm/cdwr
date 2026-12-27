// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, filled } from '../view/fixtures';
import type { Page } from '../view/nav';

import { CommandSearch } from './command-search';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The dialog, open until it is closed, as the shell holds it */
const Harness = ({
  state,
  sites,
  onOpenChange,
  onTicket,
  onIdea,
  onPage
}: {
  state: DeskState;
  sites: string[];
  onOpenChange: (open: boolean) => void;
  onTicket: (id: string) => void;
  onIdea: (id: string) => void;
  onPage: (page: Page) => void;
}) => {
  const [open, setOpen] = useState(true);
  return (
    <CommandSearch
      m={model(state, NOW)}
      state={state}
      sites={sites}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange(next);
      }}
      onTicket={onTicket}
      onIdea={onIdea}
      onPage={onPage}
    />
  );
};

/** The dialog over the filled desk, open; the callbacks record what it opens */
const mount = (sites: string[] = []) => {
  const state = filled();
  const onTicket = vi.fn();
  const onIdea = vi.fn();
  const onPage = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <Harness
      state={state}
      sites={sites}
      onOpenChange={onOpenChange}
      onTicket={onTicket}
      onIdea={onIdea}
      onPage={onPage}
    />
  );
  const input = screen.getByPlaceholderText('Search tickets, sites…');
  return { onTicket, onIdea, onPage, onOpenChange, input };
};

const type = (input: HTMLElement, value: string): void => {
  fireEvent.change(input, { target: { value } });
};

const options = (): string[] =>
  screen.queryAllByRole('option').map((o) => o.textContent ?? '');

describe('CommandSearch', () => {
  it('lists the phone pages before anything is typed, at phone width', () => {
    stubDom(true);
    mount();
    expect(options()).toEqual([
      'Home',
      'Waiting on me',
      'Not ready',
      'Dismiss pile',
      'Platform',
      'In progress',
      'Chat',
      'Tickets'
    ]);
  });

  it('lists the desktop pages before anything is typed', () => {
    mount();
    expect(options()).toEqual([
      'Overview',
      'Needs you',
      'Queue',
      'Cinema',
      'Chat',
      'Tickets',
      'Refinement',
      'Sites',
      'Agent',
      'Database',
      'Sentry',
      'Guard',
      'Activity'
    ]);
  });

  it('lists an exact id before the ids that start with the query, with where each shows up', () => {
    const { input } = mount();
    type(input, '3');
    expect(options().slice(0, 2)).toEqual([
      'COD-3Title of COD-3openreview',
      'COD-30Title of COD-30closed'
    ]);
  });

  it('lists the ids with a prefix after the exact id, the higher number first', () => {
    const { input } = mount();
    type(input, 'cod-5');
    const [exact, ...prefixed] = options();
    // COD-5 shows up only among the hand-offs, so it has no title
    expect(exact).toBe('COD-5hand-offs');
    expect(prefixed.slice(0, 2).map((o) => o.slice(0, 6))).toEqual([
      'COD-51',
      'COD-50'
    ]);
  });

  it('lists the titles that hold every word of the query', () => {
    const { input } = mount();
    type(input, 'title of cod-5');
    expect(options().map((o) => o.slice(0, 6))).toEqual(['COD-51', 'COD-50']);
  });

  it('opens a ticket that was clicked and closes', () => {
    const { input, onTicket, onOpenChange } = mount();
    type(input, '3');
    fireEvent.click(screen.getAllByRole('option')[1]);
    expect(onTicket).toHaveBeenCalledWith('COD-30');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('opens the first ticket on Enter', () => {
    const { input, onTicket } = mount();
    type(input, '3');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onTicket).toHaveBeenCalledWith('COD-3');
  });

  it('opens an idea on the Cinema page, not in the Queue', () => {
    const { input, onTicket, onIdea } = mount();
    type(input, 'cod-50');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onIdea).toHaveBeenCalledWith('COD-50');
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('offers to open an id the desk does not hold', () => {
    const { input, onTicket } = mount();
    type(input, '999');
    expect(options()[0]).toBe('Open COD-999');
    fireEvent.click(screen.getAllByRole('option')[0]);
    expect(onTicket).toHaveBeenCalledWith('COD-999');
  });

  it('says no ticket matches', () => {
    const { input, onTicket } = mount();
    type(input, 'zzzz');
    expect(screen.getByText('No ticket matches')).not.toBeNull();
    expect(options()).toEqual([]);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('goes to a page, filtered by what is typed, once the dialog is closed', async () => {
    const { input, onPage, onOpenChange } = mount();
    type(input, 'guar');
    expect(options()).toContain('Guard');
    fireEvent.click(screen.getByRole('option', { name: 'Guard' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Radix hands focus back after the close, so the page changes then
    expect(onPage).not.toHaveBeenCalled();
    await waitFor(() => expect(onPage).toHaveBeenCalledWith('guard'));
  });

  it('finds a site by its slug and goes to Sites', async () => {
    const { input, onPage } = mount(['acme', 'globex']);
    type(input, 'acm');
    fireEvent.click(screen.getByRole('option', { name: 'acme' }));
    await waitFor(() => expect(onPage).toHaveBeenCalledWith('sites'));
  });
});
