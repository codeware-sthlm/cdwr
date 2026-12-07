import { beforeEach, describe, expect, it, vi } from 'vitest';

const { openUrl, openTicket, clickPr, clickLabel, clickSnooze } = vi.hoisted(
  () => ({
    openUrl: vi.fn(() => Promise.resolve()),
    openTicket: vi.fn(),
    clickPr: vi.fn(),
    clickLabel: vi.fn(),
    clickSnooze: vi.fn()
  })
);

vi.mock('../platform', () => ({ platform: { openUrl } }));
vi.mock('./actions', () => ({ clickLabel, clickPr, clickSnooze, openTicket }));

const { press } = await import('./press');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('press', () => {
  it('opens a url through the platform opener, which the Tauri app needs', () => {
    press({
      kind: 'url',
      url: 'https://github.com/codeware-sthlm/cdwr/pull/9'
    });
    expect(openUrl).toHaveBeenCalledWith(
      'https://github.com/codeware-sthlm/cdwr/pull/9'
    );
  });

  it('opens a ticket in its pane', () => {
    press({ kind: 'ticket', ticket: 'COD-1' });
    expect(openTicket).toHaveBeenCalledWith('COD-1');
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('sends a merge and a Copilot request through the PR command', () => {
    press({ kind: 'merge', ticket: 'COD-1', host: 'nuc', pr: 9 });
    press({ kind: 'copilot', ticket: 'COD-2', host: 'mac', pr: 10 });
    expect(clickPr).toHaveBeenNthCalledWith(1, 'COD-1', 'merge', 'nuc', 9);
    expect(clickPr).toHaveBeenNthCalledWith(2, 'COD-2', 'copilot', 'mac', 10);
  });

  it('snoozes with the chosen snooze and wakes with none', () => {
    const snooze = { kind: 'until', eventAt: '2026-12-08T08:00Z' };
    press({ kind: 'snooze', ticket: 'COD-1', snooze });
    press({ kind: 'wake', ticket: 'COD-1' });
    expect(clickSnooze).toHaveBeenNthCalledWith(1, 'COD-1', snooze);
    expect(clickSnooze).toHaveBeenNthCalledWith(2, 'COD-1', null);
  });

  it('sends a label through the label command', () => {
    press({ kind: 'label', ticket: 'COD-3' });
    expect(clickLabel).toHaveBeenCalledWith('COD-3');
  });
});
