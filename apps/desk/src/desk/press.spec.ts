import { beforeEach, describe, expect, it, vi } from 'vitest';

const { openUrl, openTicket } = vi.hoisted(() => ({
  openUrl: vi.fn(() => Promise.resolve()),
  openTicket: vi.fn()
}));

vi.mock('../platform', () => ({ platform: { openUrl } }));
vi.mock('./actions', () => ({
  clickSnooze: vi.fn(),
  openTicket,
  sheetActions: { wait: { pr: vi.fn(), label: vi.fn() } }
}));

const { press } = await import('./press');

beforeEach(() => {
  openUrl.mockClear();
  openTicket.mockClear();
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

  it('opens a ticket in its sheet', () => {
    press({ kind: 'ticket', ticket: 'COD-1' });
    expect(openTicket).toHaveBeenCalledWith('COD-1');
    expect(openUrl).not.toHaveBeenCalled();
  });
});
