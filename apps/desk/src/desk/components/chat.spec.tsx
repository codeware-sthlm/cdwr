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

  it('draws a tool-use and its result as one lookup that opens to the result', () => {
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
          })
        ]
      })
    );
    expect(screen.getAllByText('linear_search')).toHaveLength(1);
    expect(screen.getByText('Completed')).not.toBeNull();
    expect(screen.queryByText('COD-1121 Docs')).toBeNull();
    fireEvent.click(screen.getByText('linear_search'));
    expect(screen.getByText('COD-1121 Docs')).not.toBeNull();
    expect(screen.getByText(/"query": "docs"/)).not.toBeNull();
  });

  it('lets a long lookup title wrap instead of cutting it', () => {
    const title = `Read ${'apps/cms/src/app/(site)/[locale]/docs/search.ts '.repeat(2)}`;
    mount(
      chatModel({ items: [event(1, 'tool-use', { id: 'a', name: title })] })
    );
    const name = screen.getByText(title.trim());
    expect(name.className).toContain('wrap-anywhere');
    expect(name.className).not.toContain('truncate');
    expect(screen.getByText('Running')).not.toBeNull();
  });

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
