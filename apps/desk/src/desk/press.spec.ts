import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  openExternal,
  openTicket,
  clickPr,
  clickLabel,
  clickSnooze,
  sendSentryDismiss,
  askAbout,
  openChatThread
} = vi.hoisted(() => ({
  openExternal: vi.fn(),
  openTicket: vi.fn(),
  clickPr: vi.fn(),
  clickLabel: vi.fn(),
  clickSnooze: vi.fn(),
  sendSentryDismiss: vi.fn(),
  askAbout: vi.fn(),
  openChatThread: vi.fn()
}));

vi.mock('./actions', () => ({
  askAbout,
  clickLabel,
  clickPr,
  clickSnooze,
  openChatThread,
  openExternal,
  openTicket,
  sendSentryDismiss
}));

const { press } = await import('./press');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('press', () => {
  it('opens a url through the external opener, which the Tauri app needs', () => {
    press({
      kind: 'url',
      url: 'https://github.com/codeware-sthlm/cdwr/pull/9'
    });
    expect(openExternal).toHaveBeenCalledWith(
      'https://github.com/codeware-sthlm/cdwr/pull/9'
    );
  });

  it('opens a ticket in its pane', () => {
    press({ kind: 'ticket', ticket: 'COD-1' });
    expect(openTicket).toHaveBeenCalledWith('COD-1');
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('sends a merge and a Copilot request through the PR command', () => {
    press({ kind: 'merge', ticket: 'COD-1', host: 'nuc', pr: 9 });
    press({ kind: 'copilot', ticket: 'COD-2', host: 'mac', pr: 10 });
    expect(clickPr).toHaveBeenNthCalledWith(1, 'COD-1', 'merge', 'nuc', 9);
    expect(clickPr).toHaveBeenNthCalledWith(2, 'COD-2', 'copilot', 'mac', 10);
  });

  it('sends a rerun through the PR command', () => {
    press({ kind: 'rerun', ticket: 'COD-4', host: 'nuc', pr: 11 });
    expect(clickPr).toHaveBeenCalledWith('COD-4', 'rerun', 'nuc', 11);
  });

  it('snoozes with the chosen snooze and wakes with none', () => {
    const snooze = { kind: 'until', eventAt: '2026-12-08T08:00Z' };
    press({ kind: 'snooze', ticket: 'COD-1', snooze });
    press({ kind: 'wake', ticket: 'COD-1' });
    expect(clickSnooze).toHaveBeenNthCalledWith(1, 'COD-1', snooze);
    expect(clickSnooze).toHaveBeenNthCalledWith(2, 'COD-1', null);
  });

  it('snoozes a Sentry card at the time of the press', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T09:30:00Z'));
    try {
      press({ kind: 'sentry-snooze', ticket: 'COD-1' });
    } finally {
      vi.useRealTimers();
    }
    expect(clickSnooze).toHaveBeenCalledWith('COD-1', {
      kind: 'sentry',
      eventAt: '2026-12-08T09:30:00.000Z'
    });
  });

  it('sends a label through the label command', () => {
    press({ kind: 'label', ticket: 'COD-3' });
    expect(clickLabel).toHaveBeenCalledWith('COD-3');
  });

  it('dismisses a Sentry ticket with its reason', () => {
    press({ kind: 'sentry-dismiss', ticket: 'COD-7', reason: "won't fix" });
    expect(sendSentryDismiss).toHaveBeenCalledWith('COD-7', "won't fix");
  });

  it('asks in a new chat thread, and opens a thread in the chat', () => {
    press({ kind: 'ask', text: 'Question about COD-5 "T": ' });
    press({ kind: 'chat-thread', thread: 't-1' });
    expect(askAbout).toHaveBeenCalledWith('Question about COD-5 "T": ');
    expect(openChatThread).toHaveBeenCalledWith('t-1');
    expect(openExternal).not.toHaveBeenCalled();
  });
});
