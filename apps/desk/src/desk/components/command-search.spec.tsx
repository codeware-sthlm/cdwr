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
import type { Press } from '../view/needs-buttons';
import { needsRows } from '../view/overview';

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
  needs,
  onOpenChange,
  onTicket,
  onIdea,
  onPage,
  onPress
}: {
  state: DeskState;
  sites: string[];
  needs: boolean;
  onOpenChange: (open: boolean) => void;
  onTicket: (id: string) => void;
  onIdea: (id: string) => void;
  onPage: (page: Page) => void;
  onPress: (p: Press) => void;
}) => {
  const [open, setOpen] = useState(true);
  const m = model(state, NOW);
  return (
    <CommandSearch
      m={m}
      state={state}
      sites={sites}
      needs={needs ? needsRows(m, new Map(), NOW) : []}
      now={NOW}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange(next);
      }}
      onTicket={onTicket}
      onIdea={onIdea}
      onPage={onPage}
      onPress={onPress}
    />
  );
};

/** The filled desk with desk controls and the watch holding COD-3's PR 7, so COD-3's row merges */
const watched = (ci = 'SUCCESS'): DeskState => {
  const s = filled();
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: [
        {
          host: 'nuc',
          at: NOW.toISOString(),
          watch: {
            'COD-3': {
              pr: 7,
              state: 'open',
              threads: 0,
              conflicting: false,
              mergeable: 'MERGEABLE',
              ci,
              copilot: 'none'
            }
          }
        }
      ]
    };
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  return s;
};

/** The dialog over the filled desk, open; the callbacks record what it opens. Without `state` it has no Needs you rows */
const mount = (sites: string[] = [], state?: DeskState) => {
  const onTicket = vi.fn();
  const onIdea = vi.fn();
  const onPage = vi.fn();
  const onPress = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <Harness
      state={state ?? filled()}
      sites={sites}
      needs={state !== undefined}
      onOpenChange={onOpenChange}
      onTicket={onTicket}
      onIdea={onIdea}
      onPage={onPage}
      onPress={onPress}
    />
  );
  const input = screen.getByPlaceholderText('Search tickets, sites…');
  return { onTicket, onIdea, onPage, onPress, onOpenChange, input };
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

  describe('actions', () => {
    const MERGE = { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 };

    it("lists a typed id's presses above its ticket", () => {
      const { input } = mount([], watched());
      type(input, '3');
      expect(screen.getByText('Actions')).not.toBeNull();
      expect(options().slice(0, 2)).toEqual(['Merge', 'Open PR #7']);
      expect(options().findIndex((o) => o.startsWith('COD-3'))).toBeGreaterThan(
        1
      );
    });

    it('shows no actions for a title search', () => {
      const { input } = mount([], watched());
      type(input, 'title of cod-3');
      expect(screen.queryByText('Actions')).toBeNull();
      expect(options()).not.toContain('Merge');
    });

    it('keeps the dialog open on a first Merge, for the confirm', () => {
      const { input, onPress, onOpenChange } = mount([], watched());
      type(input, '3');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPress).toHaveBeenCalledWith(MERGE);
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });

    it('closes on a confirming Merge', () => {
      const s = watched();
      s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
      const { input, onPress, onOpenChange } = mount([], s);
      type(input, '3');
      expect(options()[0]).toBe('Confirm merge');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPress).toHaveBeenCalledWith(MERGE);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('sends any other press and closes', () => {
      const { input, onPress, onOpenChange } = mount([], watched());
      type(input, '3');
      fireEvent.click(screen.getByRole('option', { name: 'Open PR #7' }));
      expect(onPress).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'url' })
      );
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('draws a disabled press with its reason, and Enter skips it', () => {
      const { input, onPress } = mount([], watched('FAILURE'));
      type(input, '3');
      const merge = screen.getAllByRole('option')[0];
      expect(merge.textContent).toBe('Mergechecks failure');
      expect(merge.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(merge);
      expect(onPress).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(onPress).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'url' })
      );
    });
  });
});
