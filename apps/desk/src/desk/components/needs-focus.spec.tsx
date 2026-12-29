// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import { NOW, filled } from '../view/fixtures';
import { rowButtons } from '../view/needs-buttons';
import { type NeedsRow, needsRows } from '../view/overview';

import { stubDom } from './dom-stubs';
import { NeedsFocus } from './needs-focus';
import { NeedsItem } from './needs-you';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const s = filled();
const m = model(s, NOW);

/** Three awake rows, each with its own ticket, the first with a primary button */
const ROWS: NeedsRow[] = needsRows(m, s.details, NOW)
  .map((r) => ({ ...r, snoozed: false }))
  .slice(0, 3);

const [A, B, C] = ROWS;

type Over = Partial<Parameters<typeof NeedsFocus>[0]>;

const props = (over: Over = {}) => ({
  m,
  state: s,
  now: NOW,
  rows: ROWS,
  onPress: vi.fn(),
  onCopy: vi.fn(),
  onTicket: vi.fn(),
  onList: vi.fn(),
  ...over
});

const mount = (over: Over = {}) => {
  const p = props(over);
  const utils = render(<NeedsFocus {...p} />);
  return {
    ...utils,
    p,
    again: (next: Over) => utils.rerender(<NeedsFocus {...p} {...next} />)
  };
};

const progress = (c: HTMLElement) =>
  c.querySelector('[data-focus-progress]')?.textContent;
const shown = (c: HTMLElement) =>
  c.querySelector('[data-focus-item]')?.getAttribute('data-focus-item');
const next = () => screen.getByRole('button', { name: 'Next item' });
const prev = () => screen.getByRole('button', { name: 'Previous item' });

describe('NeedsFocus', () => {
  it('needs three rows with distinct tickets to run', () => {
    expect(ROWS).toHaveLength(3);
    expect(new Set(ROWS.map((r) => r.ticket)).size).toBe(3);
  });

  it('shows the progress and the first row', () => {
    const { container } = mount();
    expect(progress(container)).toBe('1 of 3');
    expect(shown(container)).toBe(A.ticket);
  });

  it('steps with j and k and stays on the first row', async () => {
    const { container } = mount();
    const user = userEvent.setup();
    await user.keyboard('k');
    expect(progress(container)).toBe('1 of 3');
    await user.keyboard('j');
    expect(progress(container)).toBe('2 of 3');
    expect(shown(container)).toBe(B.ticket);
    await user.keyboard('k');
    expect(progress(container)).toBe('1 of 3');
  });

  it('steps with the buttons, Previous disabled on the first row', () => {
    const { container } = mount();
    expect(prev().hasAttribute('disabled')).toBe(true);
    fireEvent.click(next());
    expect(progress(container)).toBe('2 of 3');
    expect(prev().hasAttribute('disabled')).toBe(false);
    fireEvent.click(prev());
    expect(progress(container)).toBe('1 of 3');
  });

  it('ends past the last row and comes back with k', async () => {
    const { container } = mount();
    const user = userEvent.setup();
    await user.keyboard('jjj');
    expect(screen.getByText('That was the last of 3')).not.toBeNull();
    expect(progress(container)).toBe('');
    expect(next().hasAttribute('disabled')).toBe(true);
    expect(prev().hasAttribute('disabled')).toBe(false);
    await user.keyboard('k');
    expect(progress(container)).toBe('3 of 3');
    expect(shown(container)).toBe(C.ticket);
  });

  it('hands the place of a settled row to the next, never skipping one', () => {
    const { container, again } = mount();
    fireEvent.click(next());
    expect(shown(container)).toBe(B.ticket);
    again({ rows: [A, C] });
    expect(shown(container)).toBe(C.ticket);
    expect(progress(container)).toBe('2 of 2');
  });

  it('ends when the last row settles while on it', () => {
    const { container, again } = mount();
    fireEvent.click(next());
    fireEvent.click(next());
    expect(shown(container)).toBe(C.ticket);
    again({ rows: [A, B] });
    expect(screen.getByText('That was the last of 2')).not.toBeNull();
    expect(progress(container)).toBe('');
  });

  it('stays on the same ticket after a press', () => {
    const { container, p } = mount();
    const button = container.querySelector<HTMLElement>(
      '[data-focus-item] [data-press]'
    ) as HTMLElement;
    fireEvent.click(button);
    expect(p.onPress).toHaveBeenCalledTimes(1);
    expect(shown(container)).toBe(A.ticket);
    expect(progress(container)).toBe('1 of 3');
  });

  it('ignores keys typed in a field and with a modifier', async () => {
    const { container } = mount();
    render(<input aria-label="Typing" />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Typing'));
    await user.keyboard('j');
    expect(progress(container)).toBe('1 of 3');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Control>}j{/Control}');
    expect(progress(container)).toBe('1 of 3');
  });

  it('goes back to the list from the end', async () => {
    const { p } = mount();
    await userEvent.setup().keyboard('jjj');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(p.onList).toHaveBeenCalledTimes(1);
  });

  it('skips no row when the one on show and one before it settle together', () => {
    const { container, again } = mount();
    fireEvent.click(next());
    again({ rows: [C] });
    expect(shown(container)).toBe(C.ticket);
    expect(progress(container)).toBe('1 of 1');
  });

  it('stays at the end when a row arrives before the others', async () => {
    const { container, again } = mount({ rows: [B, C] });
    await userEvent.setup().keyboard('jj');
    again({ rows: [A, B, C] });
    expect(screen.getByText('That was the last of 3')).not.toBeNull();
    expect(progress(container)).toBe('');
  });

  it('opens on the ticket picked in the list', () => {
    const { container } = mount({
      state: { ...s, ui: { ...s.ui, queueTicket: B.ticket } }
    });
    expect(shown(container)).toBe(B.ticket);
    expect(progress(container)).toBe('2 of 3');
  });

  it('takes J with Caps Lock on', () => {
    const { container } = mount();
    fireEvent.keyDown(window, { key: 'J' });
    expect(progress(container)).toBe('2 of 3');
  });

  it('leaves the keys to the pane', async () => {
    const { container } = mount();
    render(
      <aside>
        <button type="button">In the pane</button>
      </aside>
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'In the pane' }));
    await user.keyboard('j');
    expect(progress(container)).toBe('1 of 3');
  });
});

describe('NeedsItem, the title', () => {
  it('is cut short in a list', () => {
    const { container } = render(
      <NeedsItem
        m={m}
        state={s}
        r={A}
        now={NOW}
        threads={[]}
        onPress={vi.fn()}
        onCopy={vi.fn()}
        onTicket={vi.fn()}
      />
    );
    const title = within(container).getByText(A.ticket).parentElement
      ?.parentElement;
    expect(title?.className).toContain('truncate');
  });
});

describe('NeedsFocus, Enter', () => {
  const primaryOf = (r: NeedsRow, state = s) =>
    rowButtons(m, state, r, NOW.getTime()).primary;

  it('presses the primary button of the row on show', async () => {
    const { p } = mount();
    const primary = primaryOf(A);
    expect(primary.disabled).toBe(false);
    await userEvent.setup().keyboard('{Enter}');
    expect(p.onPress).toHaveBeenCalledTimes(1);
    expect(p.onPress).toHaveBeenCalledWith(primary.press);
  });

  it('presses once for a held Enter', () => {
    const { p } = mount();
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'Enter', repeat: true });
    expect(p.onPress).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a field', async () => {
    const { p } = mount();
    render(<input aria-label="Typing" />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Typing'));
    await user.keyboard('{Enter}');
    expect(p.onPress).not.toHaveBeenCalled();
  });

  it('does nothing with a modifier', async () => {
    const { p } = mount();
    const user = userEvent.setup();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(p.onPress).not.toHaveBeenCalled();
  });

  it('leaves Enter to a focused button', async () => {
    const { container, p } = mount();
    const user = userEvent.setup();
    next().focus();
    await user.keyboard('{Enter}');
    expect(p.onPress).not.toHaveBeenCalledWith(primaryOf(A).press);
    // The button's own press stepped the deck
    expect(progress(container)).toBe('2 of 3');
  });

  it('takes no Enter on a disabled primary', async () => {
    // With a control token a label row's button is disabled while it labels
    const state = filled();
    state.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
    const live = model(state, NOW);
    const row = needsRows(live, state.details, NOW).find(
      (r) => r.action.kind === 'label'
    );
    expect(row).toBeDefined();
    const labelling: NeedsRow = { ...(row as NeedsRow), snoozed: false };
    state.controls.labelling = new Set([labelling.ticket]);
    expect(
      rowButtons(live, state, labelling, NOW.getTime()).primary.disabled
    ).toBe(true);
    const { p } = mount({ m: live, state, rows: [labelling, B, C] });
    await userEvent.setup().keyboard('{Enter}');
    expect(p.onPress).not.toHaveBeenCalled();
  });

  it('does nothing at the end', async () => {
    const { p } = mount();
    const user = userEvent.setup();
    await user.keyboard('jjj');
    await user.keyboard('{Enter}');
    expect(p.onPress).not.toHaveBeenCalled();
  });
});

describe('NeedsFocus, the progress bar', () => {
  const now = () =>
    Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'));

  it('reads the share stepped through', async () => {
    mount();
    expect(now()).toBeCloseTo((1 / 3) * 100, 5);
    expect(screen.getByRole('progressbar').getAttribute('aria-label')).toBe(
      '1 of 3'
    );
    await userEvent.setup().keyboard('j');
    expect(now()).toBeCloseTo((2 / 3) * 100, 5);
  });

  it('is full at the end', async () => {
    mount();
    await userEvent.setup().keyboard('jjj');
    expect(now()).toBe(100);
    expect(screen.getByRole('progressbar').getAttribute('aria-label')).toBe(
      'All stepped through'
    );
  });
});

describe('NeedsFocus, up next', () => {
  const FIVE: NeedsRow[] = Array.from({ length: 5 }, (_, n) => ({
    ...ROWS[n % 3],
    ticket: `COD-90${n}`
  }));
  const upNext = () => screen.queryByRole('region', { name: 'Up next' });

  it('shows the next two rows from the first of three', () => {
    mount();
    const list = within(upNext() as HTMLElement);
    expect(list.getByText(B.ticket)).not.toBeNull();
    expect(list.getByText(C.ticket)).not.toBeNull();
    expect(list.getAllByRole('button')).toHaveLength(2);
  });

  it('shows at most three rows', () => {
    mount({ rows: FIVE });
    const list = within(upNext() as HTMLElement);
    expect(list.getAllByRole('button')).toHaveLength(3);
    expect(list.getByText('COD-901')).not.toBeNull();
    expect(list.getByText('COD-903')).not.toBeNull();
    expect(list.queryByText('COD-904')).toBeNull();
  });

  it('shows none on the last row and at the end', async () => {
    mount();
    const user = userEvent.setup();
    await user.keyboard('jj');
    expect(upNext()).toBeNull();
    await user.keyboard('j');
    expect(upNext()).toBeNull();
  });

  it('moves the deck to the row clicked', () => {
    const { container } = mount();
    fireEvent.click(
      within(upNext() as HTMLElement).getByRole('button', {
        name: new RegExp(C.ticket)
      })
    );
    expect(shown(container)).toBe(C.ticket);
    expect(progress(container)).toBe('3 of 3');
  });
});
