// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type ChatEventKind,
  type ChatEventOf,
  type ChatItem,
  type ChatThread,
  parseChatEvent
} from '../chat';
import type { ChatModel } from '../chat-store';

import { ChatPage } from './chat';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = new Date('2026-12-21T15:00:00Z');

const thread = (over: Partial<ChatThread> = {}): ChatThread => ({
  id: 't1',
  title: 'Docs search finds nothing in Swedish',
  status: 'open',
  created_at: '2026-12-21T14:02:00Z',
  updated_at: '2026-12-21T14:50:00Z',
  ...over
});

const event = <K extends ChatEventKind>(
  id: number,
  kind: K,
  body: ChatEventOf<K>['body'],
  actor: string | null = null
): ChatItem =>
  parseChatEvent({ id, at: '2026-12-21T14:02:00Z', kind, actor, body });

const chatModel = (over: Partial<ChatModel> = {}): ChatModel => ({
  available: true,
  threads: [thread()],
  selected: thread(),
  selectedId: 't1',
  items: [],
  loading: false,
  readError: null,
  closed: false,
  canPost: true,
  sending: false,
  sendNote: null,
  dismissed: new Set(),
  acts: new Map(),
  filed: new Map(),
  proposals: new Map(),
  ...over
});

const handlers = () => ({
  onSelect: vi.fn(),
  onSend: vi.fn(() => Promise.resolve(true)),
  onFile: vi.fn(),
  onPress: vi.fn(),
  onDismiss: vi.fn()
});

const mount = (chat: ChatModel, h = handlers()) => {
  render(<ChatPage chat={chat} now={NOW} {...h} />);
  return h;
};

const MERGE = { ticket: 'COD-12', pr: 5 };

describe('the conversation', () => {
  it('shows who wrote each message, the time and an avatar in the header row', () => {
    mount(
      chatModel({
        items: [
          event(1, 'user-text', { text: 'Is search broken?' }, 'hakans-mac'),
          event(2, 'agent-text', { text: 'It indexes one locale only.' })
        ]
      })
    );
    expect(screen.getByText('You')).not.toBeNull();
    expect(screen.getByText('HS')).not.toBeNull();
    expect(screen.getByText('Agent')).not.toBeNull();
    expect(screen.getByText('Is search broken?')).not.toBeNull();
    expect(screen.getByText('It indexes one locale only.')).not.toBeNull();
    const times = document.querySelectorAll('time');
    expect(times).toHaveLength(2);
    expect(times[0].getAttribute('datetime')).toBe('2026-12-21T14:02:00Z');
  });

  it('folds tool calls into one quiet line that opens a sheet with each call', () => {
    mount(
      chatModel({
        items: [
          event(1, 'tool-use', {
            id: 'a',
            name: 'linear_search',
            input: { query: 'docs' }
          }),
          event(2, 'tool-result', {
            id: 'a',
            text: 'COD-1121 Docs',
            error: false
          }),
          event(3, 'tool-use', { id: 'b', name: 'mcp__linear__get_issue' }),
          event(4, 'tool-result', { id: 'b', text: 'ok', error: false })
        ]
      })
    );
    const line = screen.getByRole('button', { name: /2 tool calls/ });
    expect(line.textContent).toContain(
      '2 tool calls · linear_search, get_issue'
    );
    expect(line.className).toContain('min-h-11');
    expect(screen.queryByText('Completed')).toBeNull();
    fireEvent.click(line);
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('Tool calls')).not.toBeNull();
    expect(within(sheet).getAllByText('Completed')).toHaveLength(2);
    expect(within(sheet).queryByText('COD-1121 Docs')).toBeNull();
    fireEvent.click(within(sheet).getByText('linear_search'));
    expect(within(sheet).getByText('COD-1121 Docs')).not.toBeNull();
    expect(within(sheet).getByText(/"query": "docs"/)).not.toBeNull();
  });

  it('counts the failed calls on the line and opens the first failed one in the sheet', () => {
    mount(
      chatModel({
        items: [
          event(1, 'tool-use', { id: 'a', name: 'Grep' }),
          event(2, 'tool-result', { id: 'a', text: 'fine', error: false }),
          event(3, 'tool-use', { id: 'b', name: 'Bash' }),
          event(4, 'tool-result', { id: 'b', text: 'exit 1', error: true })
        ]
      })
    );
    const line = screen.getByRole('button', { name: /2 tool calls/ });
    expect(line.textContent).toContain('· 1 failed');
    fireEvent.click(line);
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('exit 1')).not.toBeNull();
    expect(within(sheet).queryByText('fine')).toBeNull();
  });

  it('keeps the open sheet current as the turn adds a call, and returns focus to the line on close', async () => {
    const items = [event(1, 'tool-use', { id: 'a', name: 'Grep' })];
    const h = handlers();
    const view = render(
      <ChatPage chat={chatModel({ items })} now={NOW} {...h} />
    );
    const line = screen.getByRole('button', { name: /1 tool call/ });
    fireEvent.click(line);
    expect(
      within(screen.getByRole('dialog')).getAllByText('Running')
    ).toHaveLength(1);
    view.rerender(
      <ChatPage
        chat={chatModel({
          items: [...items, event(2, 'tool-use', { id: 'b', name: 'Read' })]
        })}
        now={NOW}
        {...h}
      />
    );
    expect(
      within(screen.getByRole('dialog')).getAllByText('Running')
    ).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('2 tool calls')
    );
  });

  it('lets a long lookup title wrap instead of cutting it', () => {
    const title = `Read ${'apps/cms/src/app/(site)/[locale]/docs/search.ts '.repeat(2)}`;
    mount(
      chatModel({ items: [event(1, 'tool-use', { id: 'a', name: title })] })
    );
    fireEvent.click(screen.getByRole('button', { name: /1 tool call/ }));
    const name = within(screen.getByRole('dialog')).getByText(title.trim());
    expect(name.className).toContain('wrap-anywhere');
    expect(name.className).not.toContain('truncate');
    expect(screen.getByText('Running')).not.toBeNull();
  });

  it('breaks the line where the agent writes text', () => {
    mount(
      chatModel({
        items: [
          event(1, 'tool-use', { id: 'a', name: 'Grep' }),
          event(2, 'agent-text', { text: 'Found it.' }),
          event(3, 'tool-use', { id: 'b', name: 'Read' })
        ]
      })
    );
    expect(screen.getAllByRole('button', { name: /1 tool call/ })).toHaveLength(
      2
    );
  });
});

describe('the working indicator', () => {
  const SOON = new Date('2026-12-21T14:03:00Z');
  const asked = event(1, 'user-text', { text: 'Find it' });

  it('shows Working… under a user message that has no reply yet, and goes at the turn end', () => {
    const view = render(
      <ChatPage
        chat={chatModel({ items: [asked] })}
        now={SOON}
        {...handlers()}
      />
    );
    expect(screen.getByText('Working…')).not.toBeNull();
    expect(screen.getByText('Agent')).not.toBeNull();
    view.rerender(
      <ChatPage
        chat={chatModel({
          items: [
            asked,
            event(2, 'agent-text', { text: 'Done' }),
            event(3, 'turn-end', { upto: 1, cost: 0.1 })
          ]
        })}
        now={SOON}
        {...handlers()}
      />
    );
    expect(screen.queryByText('Working…')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('$0.10')).not.toBeNull();
  });

  it('says what the running tool does, at the bottom of the reply', () => {
    render(
      <ChatPage
        chat={chatModel({
          items: [
            asked,
            event(2, 'tool-use', {
              id: 'a',
              name: 'Read',
              input: { file_path: '/repo/apps/desk/chat.ts' }
            })
          ]
        })}
        now={SOON}
        {...handlers()}
      />
    );
    expect(screen.getByRole('status').textContent).toBe('Reading chat.ts…');
    expect(screen.getAllByText('Agent')).toHaveLength(1);
  });

  it('says how long the agent has been quiet, without a spinner', () => {
    render(
      <ChatPage
        chat={chatModel({ items: [asked] })}
        now={new Date('2026-12-21T14:20:00Z')}
        {...handlers()}
      />
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('No reply for 18 min');
    expect(status.querySelector('svg')).toBeNull();
  });

  it('names a tool that has gone quiet, in hours past the hour', () => {
    render(
      <ChatPage
        chat={chatModel({
          items: [
            asked,
            event(2, 'tool-use', { id: 'b', name: 'Bash', input: {} })
          ]
        })}
        now={new Date('2026-12-21T15:07:00Z')}
        {...handlers()}
      />
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Running Bash, no news for 1 h 5 min'
    );
  });

  it('shows nothing on a closed thread', () => {
    render(
      <ChatPage
        chat={chatModel({
          items: [asked],
          closed: true,
          canPost: false,
          selected: thread({ status: 'closed' })
        })}
        now={SOON}
        {...handlers()}
      />
    );
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the end of a turn', () => {
  it('ends a turn with its cost, and says when the cap stopped it', () => {
    mount(
      chatModel({
        items: [
          event(1, 'turn-end', { upto: 1, cost: 0.4, turns: 3 }),
          event(2, 'turn-end', { upto: 2, error: 'cap' })
        ]
      })
    );
    expect(screen.getByText('$0.40 · 3 turns')).not.toBeNull();
    expect(screen.getByText('Stopped at the monthly chat cap.')).not.toBeNull();
  });

  it('shows an event it cannot read as one muted line', () => {
    mount(
      chatModel({
        items: [
          parseChatEvent({ id: 9, at: '2026-12-21T14:02:00Z', kind: 'x' })
        ]
      })
    );
    expect(screen.getByText(/cannot read \(#9\)/)).not.toBeNull();
  });
});

describe('the ticket draft', () => {
  const draft = event(4, 'ticket-draft', {
    title: 'Index every locale',
    description: 'Build the index for **every** locale.',
    ready: false
  });

  it('files only when File ticket is pressed', () => {
    const h = mount(chatModel({ items: [draft] }));
    expect(screen.getByText('Index every locale')).not.toBeNull();
    expect(
      screen.getByText('Nothing is filed until you press File.')
    ).not.toBeNull();
    expect(h.onFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'File ticket' }));
    expect(h.onFile).toHaveBeenCalledWith(4);
  });

  it('waits while the command is pending', () => {
    mount(
      chatModel({
        items: [draft],
        filed: new Map([['4', { state: 'pending' }]])
      })
    );
    const button = screen.getByRole('button', { name: 'Filing…' });
    expect(button.hasAttribute('disabled')).toBe(true);
  });

  it('says it is filed, from any device, and offers no button', () => {
    mount(
      chatModel({
        items: [draft],
        filed: new Map([['4', { state: 'applied', at: null }]])
      })
    );
    expect(screen.getByText('Ticket filed')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'File ticket' })).toBeNull();
  });

  it('shows why the command was refused and lets it be pressed again', () => {
    mount(
      chatModel({
        items: [draft],
        acts: new Map([[4, { state: 'refused', note: 'Linear said no' }]])
      })
    );
    expect(screen.getByText('Linear said no')).not.toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'File ticket' })
        .hasAttribute('disabled')
    ).toBe(false);
  });

  it('shows a refusal that came as a row, with the button back', () => {
    mount(
      chatModel({
        items: [draft],
        filed: new Map([['4', { state: 'refused', note: 'Linear said no' }]])
      })
    );
    expect(screen.getByText('Linear said no')).not.toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'File ticket' })
        .hasAttribute('disabled')
    ).toBe(false);
  });
});

describe('the command card', () => {
  const proposal = (args: unknown) =>
    event(5, 'command-proposal', { kind: 'merge', args, why: 'CI is green' });

  it('shows the command exactly and sends or dismisses on a press', () => {
    const h = mount(chatModel({ items: [proposal(MERGE)] }));
    expect(screen.getByText('CI is green')).not.toBeNull();
    expect(screen.getByText(`merge ${JSON.stringify(MERGE)}`)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(h.onPress).toHaveBeenCalledWith(5);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(h.onDismiss).toHaveBeenCalledWith(5);
  });

  it('cannot be sent when the function would refuse its args, and says why', () => {
    mount(chatModel({ items: [proposal({ ticket: 'COD-12' })] }));
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
    ).toBe(true);
    expect(
      screen.getByText('merge takes a ticket and a PR number')
    ).not.toBeNull();
  });

  it('collapses a dismissed card to one line', () => {
    mount(chatModel({ items: [proposal(MERGE)], dismissed: new Set([5]) }));
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getByText(/^Dismissed: merge/)).not.toBeNull();
  });

  it('shows a sent card as sent, without its buttons', () => {
    mount(
      chatModel({
        items: [proposal(MERGE)],
        proposals: new Map([[5, { state: 'pending' }]])
      })
    );
    expect(
      screen.getByText('Sent, the scheduler applies it next')
    ).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('shows what the scheduler said of an applied command', () => {
    mount(
      chatModel({
        items: [proposal(MERGE)],
        proposals: new Map([[5, { state: 'applied', note: 'merged' }]])
      })
    );
    expect(screen.getByText('merged')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it("shows the scheduler's refusal and keeps the buttons", () => {
    mount(
      chatModel({
        items: [proposal(MERGE)],
        proposals: new Map([[5, { state: 'refused', note: 'PR is not green' }]])
      })
    );
    expect(screen.getByText('PR is not green')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
    ).toBe(false);
  });

  it('cannot send a proposal over a day old, and says where to go', () => {
    mount(
      chatModel({
        items: [proposal(MERGE)],
        proposals: new Map([[5, { state: 'stale' }]])
      })
    );
    expect(
      screen.getByText("Over a day old — use the command's own page")
    ).not.toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')
    ).toBe(true);
  });
});

describe('the composer', () => {
  it('offers starters while the thread is empty, and a starter fills the box', () => {
    mount(chatModel({ items: [], selected: null, selectedId: null }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Draft a ticket for…' })
    );
    expect(
      screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…')
        .value
    ).toBe('Draft a ticket for…');
  });

  it('has no starters once the thread has messages', () => {
    mount(chatModel({ items: [event(1, 'user-text', { text: 'hi' })] }));
    expect(
      screen.queryByRole('button', { name: 'What is waiting on me?' })
    ).toBeNull();
  });

  it('sends the text and clears the box; a refused send keeps it', async () => {
    const h = handlers();
    mount(chatModel(), h);
    const box =
      screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…');
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith('Hello'));
    await waitFor(() => expect(box.value).toBe(''));
    h.onSend.mockResolvedValueOnce(false);
    fireEvent.change(box, { target: { value: 'Again' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledTimes(2));
    expect(box.value).toBe('Again');
  });

  it('is disabled while sending and shows why a send failed', () => {
    mount(
      chatModel({
        sending: true,
        canPost: false,
        sendNote: 'The message was not sent.'
      })
    );
    expect(
      screen
        .getByPlaceholderText<HTMLTextAreaElement>('Message the agent…')
        .hasAttribute('disabled')
    ).toBe(true);
    expect(screen.getByText('The message was not sent.')).not.toBeNull();
  });
});

describe('a closed thread', () => {
  it('is read only, says why, and starts a new thread', () => {
    const closed = thread({ status: 'closed' });
    const h = mount(
      chatModel({
        selected: closed,
        threads: [closed],
        closed: true,
        canPost: false,
        items: [event(1, 'user-text', { text: 'hi' })]
      })
    );
    expect(screen.getAllByText('closed').length).toBeGreaterThan(0);
    expect(screen.queryByPlaceholderText('Message the agent…')).toBeNull();
    expect(
      screen.getByText(/closed after 7 days without a message/)
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start a new thread' }));
    expect(h.onSelect).toHaveBeenCalledWith(null);
  });
});

describe('the thread list', () => {
  const threads = [
    thread(),
    thread({
      id: 't2',
      title: 'Fly 502',
      status: 'closed',
      updated_at: '2026-12-21T12:00:00Z'
    })
  ];

  it('starts hidden on a phone, opens on the toggle and selects a thread', () => {
    const h = mount(chatModel({ threads }));
    expect(screen.queryByRole('complementary', { name: 'Threads' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show threads' }));
    const list = screen.getByRole('complementary', { name: 'Threads' });
    expect(within(list).getByText('Fly 502')).not.toBeNull();
    expect(within(list).getByText('10 min ago')).not.toBeNull();
    expect(within(list).getByText('3 h ago')).not.toBeNull();
    fireEvent.click(within(list).getByText('Fly 502'));
    expect(h.onSelect).toHaveBeenCalledWith('t2');
    fireEvent.click(within(list).getByRole('button', { name: /New thread/ }));
    expect(h.onSelect).toHaveBeenCalledWith(null);
  });

  it('marks the selected thread and keeps a long title in its row', () => {
    const long = 'Why does the preview deploy answer 502 for a minute '
      .repeat(2)
      .trim();
    const t = thread({ title: long });
    mount(chatModel({ threads: [t], selected: t }));
    fireEvent.click(screen.getByRole('button', { name: 'Show threads' }));
    const row = document.querySelector('[data-thread="t1"]');
    expect(row?.getAttribute('aria-current')).toBe('true');
    expect(row?.className).toContain('min-w-0');
    expect(within(row as HTMLElement).getByText(long).className).toContain(
      'truncate'
    );
  });
});

describe('without a control token', () => {
  it('lists the threads and says reading and posting need the token', () => {
    const h = mount(
      chatModel({
        available: false,
        selected: null,
        selectedId: null,
        threads: [thread()]
      })
    );
    expect(screen.getByText(/need the control token/)).not.toBeNull();
    expect(screen.queryByPlaceholderText('Message the agent…')).toBeNull();
    const row = screen.getByText('Docs search finds nothing in Swedish');
    expect(row.closest('button')?.hasAttribute('disabled')).toBe(true);
    fireEvent.click(row);
    expect(h.onSelect).not.toHaveBeenCalled();
  });
});
