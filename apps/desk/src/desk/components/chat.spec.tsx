// @vitest-environment jsdom
import {
  act,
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
import { FakeRecognition, stubDom } from './dom-stubs';
import { DICTATION_GRACE_MS } from './use-dictation';

beforeEach(() => {
  stubDom();
  // The list's filter is kept on the device
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = new Date('2026-12-21T15:00:00Z');

const thread = (over: Partial<ChatThread> = {}): ChatThread => ({
  id: 't1',
  title: 'Docs search finds nothing in Swedish',
  status: 'open',
  labels: [],
  created_at: '2026-12-21T14:02:00Z',
  updated_at: '2026-12-21T14:50:00Z',
  reopened_at: null,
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
  source: null,
  pin: null,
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
  busy: false,
  actionNote: null,
  search: { query: '', hits: [], loading: false, error: null },
  ...over
});

const handlers = () => ({
  onSelect: vi.fn(),
  onSend: vi.fn(() => Promise.resolve(true)),
  onFile: vi.fn(),
  onApply: vi.fn(),
  onPress: vi.fn(),
  onDismiss: vi.fn(),
  onClose: vi.fn(),
  onReopen: vi.fn(),
  onLabel: vi.fn((_labels: readonly string[]) => Promise.resolve(true)),
  onSearch: vi.fn((_query: string) => Promise.resolve())
});

const mount = (chat: ChatModel, h = handlers()) => {
  render(<ChatPage chat={chat} now={NOW} {...h} />);
  return h;
};

const MERGE = { ticket: 'COD-12', pr: 5 };

describe('the conversation', () => {
  it('pins the item the thread was asked from at the top, with its kind and why', () => {
    mount(
      chatModel({
        pin: {
          id: 'COD-12',
          title: 'Fix search',
          kind: 'Your review',
          why: 'Waiting on you'
        }
      })
    );
    const pin = screen.getByTestId('chat-pin');
    expect(pin.textContent).toContain('COD-12');
    expect(pin.textContent).toContain('Fix search');
    expect(pin.textContent).toContain('Your review · Waiting on you');
  });

  it('links the thread header to its source, and shows none without one', () => {
    mount(
      chatModel({
        source: { label: 'Open card', href: '#/cinema/COD-9' }
      })
    );
    const link = document.querySelector('[data-chat-source]');
    expect(link?.textContent).toBe('Open card');
    expect(link?.getAttribute('href')).toBe('#/cinema/COD-9');
    cleanup();
    mount(chatModel());
    expect(document.querySelector('[data-chat-source]')).toBeNull();
  });

  it('shows no pin on a thread asked from nothing', () => {
    mount(chatModel());
    expect(screen.queryByTestId('chat-pin')).toBeNull();
  });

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

describe('the ticket edit', () => {
  const edit = event(6, 'ticket-edit', {
    ticket: 'COD-12',
    field: 'title',
    before: 'Search finds nothing',
    after: 'Search finds Swedish docs',
    why: 'The old title names the symptom'
  });

  it('shows the ticket, the field, the old value struck and the new below it, and why', () => {
    mount(chatModel({ items: [edit] }));
    const card = document.querySelector('[data-ticket-edit]');
    expect(card?.textContent).toContain('COD-12');
    expect(card?.textContent).toContain('title');
    const before = screen.getByText('Search finds nothing');
    expect(before.tagName).toBe('DEL');
    expect(before.className).toContain('line-through');
    const after = screen.getByText('Search finds Swedish docs');
    expect(after.tagName).toBe('INS');
    expect(
      before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByText('The old title names the symptom')).not.toBeNull();
    expect(
      screen.getByText('Nothing changes until you press Apply.')
    ).not.toBeNull();
  });

  it('applies only when Apply is pressed', () => {
    const h = mount(chatModel({ items: [edit] }));
    expect(h.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(h.onApply).toHaveBeenCalledWith(6);
  });

  it('folds a long description and opens it on Show more', () => {
    const long = 'A long line of the description. '.repeat(20);
    mount(
      chatModel({
        items: [
          event(6, 'ticket-edit', {
            ticket: 'COD-12',
            field: 'description',
            before: 'Short',
            after: long,
            why: null
          })
        ]
      })
    );
    const after = document.querySelector('ins');
    expect(after?.className).toContain('line-clamp-3');
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(after?.className).not.toContain('line-clamp-3');
    expect(screen.getByRole('button', { name: 'Show less' })).not.toBeNull();
  });

  it('waits while the command is pending', () => {
    mount(
      chatModel({
        items: [edit],
        filed: new Map([['6', { state: 'pending' }]])
      })
    );
    expect(
      screen.getByRole('button', { name: 'Applying…' }).hasAttribute('disabled')
    ).toBe(true);
  });

  it('says it is applied, from any device, and offers no button', () => {
    mount(
      chatModel({
        items: [edit],
        filed: new Map([['6', { state: 'applied', at: null }]])
      })
    );
    expect(screen.getByText('Applied')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  });

  it('shows why it was refused and lets it be pressed again', () => {
    mount(
      chatModel({
        items: [edit],
        filed: new Map([['6', { state: 'refused', note: 'Linear said no' }]])
      })
    );
    expect(screen.getByText('Linear said no')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: 'Apply' }).hasAttribute('disabled')
    ).toBe(false);
  });
});

describe('the production command card', () => {
  const RESTART = { tenant: 'moon', app: 'cdwr-cms-moon', sha: null };
  const restart = event(5, 'command-proposal', {
    kind: 'restart',
    args: RESTART,
    why: 'The moon cms is down'
  });

  it('is marked Production and its button reads Send…', () => {
    mount(chatModel({ items: [restart] }));
    expect(screen.getByText('Production')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Send…' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('sends only after the tenant is typed in the confirm', () => {
    const h = mount(chatModel({ items: [restart] }));
    fireEvent.click(screen.getByRole('button', { name: 'Send…' }));
    expect(h.onPress).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', {
      name: 'Confirm: Restart cdwr-cms-moon'
    });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Type moon to confirm'), {
      target: { value: 'moo' }
    });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Type moon to confirm'), {
      target: { value: 'moon' }
    });
    fireEvent.click(confirm);
    expect(h.onPress).toHaveBeenCalledTimes(1);
    expect(h.onPress).toHaveBeenCalledWith(5);
    expect(screen.queryByLabelText('Type moon to confirm')).toBeNull();
  });

  it('sends nothing when the confirm is cancelled', () => {
    const h = mount(chatModel({ items: [restart] }));
    fireEvent.click(screen.getByRole('button', { name: 'Send…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Type moon to confirm')).toBeNull();
    expect(h.onPress).not.toHaveBeenCalled();
  });

  it('keeps today’s Send, with no badge, on a command that touches no production app', () => {
    const h = mount(
      chatModel({
        items: [
          event(5, 'command-proposal', {
            kind: 'merge',
            args: MERGE,
            why: 'CI is green'
          })
        ]
      })
    );
    expect(screen.queryByText('Production')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(h.onPress).toHaveBeenCalledWith(5);
    expect(screen.queryByLabelText(/to confirm/)).toBeNull();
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
    expect(screen.getByText(/This thread is closed/)).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Close thread' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start a new thread' }));
    expect(h.onSelect).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Reopen thread' }));
    expect(h.onReopen).toHaveBeenCalledTimes(1);
  });

  it('shows a refused reopen beside the thread', () => {
    const closed = thread({ status: 'closed' });
    mount(
      chatModel({
        selected: closed,
        closed: true,
        canPost: false,
        actionNote: 'Bad action'
      })
    );
    expect(screen.getByRole('alert').textContent).toBe('Bad action');
  });
});

describe('closing a thread', () => {
  it('has a Close thread button on an open thread', () => {
    const h = mount(chatModel());
    fireEvent.click(screen.getByRole('button', { name: 'Close thread' }));
    expect(h.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Reopen thread' })).toBeNull();
  });

  it('has none for a new thread, and waits while a change is in flight', () => {
    mount(chatModel({ selected: null, selectedId: null }));
    expect(screen.queryByRole('button', { name: 'Close thread' })).toBeNull();
    cleanup();
    mount(chatModel({ busy: true }));
    expect(
      screen
        .getByRole('button', { name: 'Close thread' })
        .hasAttribute('disabled')
    ).toBe(true);
  });
});

describe('the labels of a thread', () => {
  const labelled = thread({ labels: ['docs', 'search'] });

  it('shows chips that remove their label', () => {
    const h = mount(chatModel({ selected: labelled, threads: [labelled] }));
    expect(screen.getByText('docs')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove label docs' }));
    expect(h.onLabel).toHaveBeenCalledWith(['search']);
  });

  it('adds a label on Enter and clears the box when it was taken', async () => {
    const h = mount(chatModel({ selected: labelled, threads: [labelled] }));
    const box = screen.getByRole<HTMLInputElement>('combobox', {
      name: 'Add a label'
    });
    fireEvent.change(box, { target: { value: ' bug ' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() =>
      expect(h.onLabel).toHaveBeenCalledWith(['docs', 'search', 'bug'])
    );
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('keeps the text when the labels were refused, and shows the note', async () => {
    const h = handlers();
    h.onLabel.mockResolvedValueOnce(false);
    mount(
      chatModel({
        selected: labelled,
        threads: [labelled],
        actionNote:
          'A thread takes at most 8 labels, each 1 to 24 of a-z, 0-9 and -.'
      }),
      h
    );
    const box = screen.getByRole<HTMLInputElement>('combobox', {
      name: 'Add a label'
    });
    fireEvent.change(box, { target: { value: 'Bad!' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(h.onLabel).toHaveBeenCalledTimes(1));
    expect(box.value).toBe('Bad!');
    expect(screen.getByRole('alert').textContent).toContain('at most 8 labels');
  });

  it('suggests the labels in use on other threads, not those it has', () => {
    const other = thread({ id: 't2', labels: ['fly', 'docs'] });
    mount(chatModel({ selected: labelled, threads: [labelled, other] }));
    const options = [...document.querySelectorAll('datalist option')].map((o) =>
      o.getAttribute('value')
    );
    expect(options).toEqual(['fly']);
  });

  it('does not send an empty box', () => {
    const h = mount(chatModel());
    const box = screen.getByRole('combobox', { name: 'Add a label' });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    expect(h.onLabel).not.toHaveBeenCalled();
  });
});

describe('a label suggestion', () => {
  const suggestion = event(6, 'label-suggestion', { labels: ['docs', 'bug'] });

  it('adds nothing until a chip is pressed, then adds that label to the thread’s', () => {
    const t = thread({ labels: ['bug'] });
    const h = mount(
      chatModel({ items: [suggestion], selected: t, threads: [t] })
    );
    expect(h.onLabel).not.toHaveBeenCalled();
    const card = document.querySelector('[data-label-suggestion]');
    // `bug` is on the thread already: only `docs` is offered
    const chips = within(card as HTMLElement).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['docs', 'Ignore']);
    fireEvent.click(chips[0]);
    expect(h.onLabel).toHaveBeenCalledWith(['bug', 'docs']);
  });

  it('hides once every label is on the thread', () => {
    const t = thread({ labels: ['bug', 'docs'] });
    mount(chatModel({ items: [suggestion], selected: t, threads: [t] }));
    expect(document.querySelector('[data-label-suggestion]')).toBeNull();
  });

  it('is hidden on this device by Ignore', () => {
    const h = mount(chatModel({ items: [suggestion] }));
    fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
    expect(h.onDismiss).toHaveBeenCalledWith(6);
    cleanup();
    mount(chatModel({ items: [suggestion], dismissed: new Set([6]) }));
    expect(document.querySelector('[data-label-suggestion]')).toBeNull();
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

describe('filtering and searching the thread list', () => {
  const threads = [
    thread({ labels: ['docs'] }),
    thread({
      id: 't2',
      title: 'Fly 502',
      status: 'closed',
      labels: ['fly'],
      updated_at: '2026-12-21T12:00:00Z'
    }),
    thread({
      id: 't3',
      title: 'Merge COD-3',
      labels: ['docs', 'fly'],
      updated_at: '2026-12-21T11:00:00Z'
    })
  ];

  const list = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Show threads' }));
    return screen.getByRole('complementary', { name: 'Threads' });
  };
  const rows = (el: HTMLElement) =>
    [...el.querySelectorAll('[data-thread]')].map((r) =>
      r.getAttribute('data-thread')
    );

  it('shows all threads at first, then the open or the closed ones', () => {
    mount(chatModel({ threads }));
    const aside = list();
    expect(rows(aside)).toEqual(['t1', 't2', 't3']);
    fireEvent.click(within(aside).getByRole('radio', { name: 'Open' }));
    expect(rows(aside)).toEqual(['t1', 't3']);
    fireEvent.click(within(aside).getByRole('radio', { name: 'Closed' }));
    expect(rows(aside)).toEqual(['t2']);
    fireEvent.click(within(aside).getByRole('radio', { name: 'All' }));
    expect(rows(aside)).toEqual(['t1', 't2', 't3']);
  });

  it('keeps the threads with any chosen label, from the labels on the loaded threads', () => {
    mount(chatModel({ threads }));
    const aside = list();
    const chips = within(aside).getByRole('group', { name: 'Labels' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['docs', 'fly']);
    fireEvent.click(within(chips).getByRole('button', { name: 'fly' }));
    expect(rows(aside)).toEqual(['t2', 't3']);
    fireEvent.click(within(chips).getByRole('button', { name: 'docs' }));
    expect(rows(aside)).toEqual(['t1', 't2', 't3']);
    fireEvent.click(within(chips).getByRole('button', { name: 'fly' }));
    expect(rows(aside)).toEqual(['t1', 't3']);
  });

  it('keeps the choice on the device, for the next visit', () => {
    mount(chatModel({ threads }));
    fireEvent.click(within(list()).getByRole('radio', { name: 'Closed' }));
    expect(
      JSON.parse(localStorage.getItem('aq-chat-filter') ?? 'null')
    ).toEqual({ status: 'closed', labels: [] });
    cleanup();
    mount(chatModel({ threads }));
    expect(rows(list())).toEqual(['t2']);
  });

  it('survives a filter in storage it cannot read', () => {
    localStorage.setItem('aq-chat-filter', '{"status":"nope"');
    mount(chatModel({ threads }));
    expect(rows(list())).toEqual(['t1', 't2', 't3']);
  });

  it('filters by title as the box is typed in', () => {
    mount(chatModel({ threads }));
    const aside = list();
    fireEvent.change(within(aside).getByRole('searchbox'), {
      target: { value: 'fly' }
    });
    expect(rows(aside)).toEqual(['t2']);
    fireEvent.change(within(aside).getByRole('searchbox'), {
      target: { value: 'zzz' }
    });
    expect(within(aside).getByText('No thread matches')).not.toBeNull();
  });

  it('asks for a message search after a pause, and lists the hits under the titles', async () => {
    const hit = {
      thread: 't2',
      event: 9,
      at: '2026-12-21T12:00:00Z',
      snippet: 'the 502 came back'
    };
    const h = handlers();
    mount(
      chatModel({
        threads,
        search: { query: 'moon', hits: [hit], loading: false, error: null }
      }),
      h
    );
    const aside = list();
    fireEvent.change(within(aside).getByRole('searchbox'), {
      target: { value: 'moon' }
    });
    expect(h.onSearch).not.toHaveBeenCalledWith('moon');
    await waitFor(() => expect(h.onSearch).toHaveBeenCalledWith('moon'));
    const hits = within(aside).getByRole('region', { name: 'Messages' });
    expect(within(hits).getByText('the 502 came back')).not.toBeNull();
    fireEvent.click(within(hits).getByText('the 502 came back'));
    expect(h.onSelect).toHaveBeenCalledWith('t2');
  });

  it('lists no hits for one character, and says when none match or the search failed', () => {
    mount(chatModel({ threads }));
    const aside = list();
    const box = within(aside).getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'm' } });
    expect(
      within(aside).queryByRole('region', { name: 'Messages' })
    ).toBeNull();
    fireEvent.change(box, { target: { value: 'mo' } });
    // The search for 'mo' hasn't run yet, so nothing says none match
    expect(within(aside).queryByText('No message matches.')).toBeNull();
    cleanup();
    mount(
      chatModel({
        threads,
        search: { query: 'mo', hits: [], loading: false, error: null }
      })
    );
    const none = list();
    fireEvent.change(within(none).getByRole('searchbox'), {
      target: { value: 'mo' }
    });
    expect(within(none).getByText('No message matches.')).not.toBeNull();
    cleanup();
    mount(
      chatModel({
        threads,
        search: { query: 'mo', hits: [], loading: false, error: 'Bad action' }
      })
    );
    const failed = list();
    fireEvent.change(within(failed).getByRole('searchbox'), {
      target: { value: 'mo' }
    });
    expect(within(failed).getByRole('alert').textContent).toBe('Bad action');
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

describe('the prefilled box', () => {
  const field = () =>
    screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…');

  it('puts the text in the box and, when asked to, takes focus with the caret at its end, within the render', () => {
    render(
      <ChatPage
        chat={chatModel()}
        now={NOW}
        {...handlers()}
        prefill={{ text: 'Draft a ticket: ', seq: 1, focus: true }}
      />
    );
    const box = field();
    expect(box.value).toBe('Draft a ticket: ');
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe('Draft a ticket: '.length);
  });

  it('is applied once: a box that mounts after it was taken stays empty and unfocused', () => {
    const onPrefilled = vi.fn();
    const h = handlers();
    const { rerender } = render(
      <ChatPage
        chat={chatModel({ selected: null, selectedId: null })}
        now={NOW}
        {...h}
        prefill={{ text: 'Draft a ticket: ', seq: 1, focus: true }}
        onPrefilled={onPrefilled}
      />
    );
    expect(onPrefilled).toHaveBeenCalledTimes(1);
    // The first send moves the box to the new thread, and the page, which cleared the prefill, renders again
    rerender(
      <ChatPage
        chat={chatModel()}
        now={NOW}
        {...h}
        prefill={null}
        onPrefilled={onPrefilled}
      />
    );
    expect(field().value).toBe('');
    expect(document.activeElement).not.toBe(field());
    expect(onPrefilled).toHaveBeenCalledTimes(1);
  });

  it('keeps the text a box already holds when the ask takes focus, and puts the caret after it', () => {
    const h = handlers();
    const chat = chatModel({ selected: null, selectedId: null });
    const { rerender } = render(<ChatPage chat={chat} now={NOW} {...h} />);
    fireEvent.change(field(), { target: { value: 'Fix the search' } });
    rerender(
      <ChatPage
        chat={chat}
        now={NOW}
        {...h}
        prefill={{ text: 'Draft a ticket: ', seq: 1, focus: true }}
      />
    );
    expect(field().value).toBe('Fix the search');
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe('Fix the search'.length);
  });

  it('leaves focus alone without the ask', () => {
    render(
      <ChatPage
        chat={chatModel()}
        now={NOW}
        {...handlers()}
        prefill={{ text: 'Question: ', seq: 1 }}
      />
    );
    expect(document.activeElement).toBe(document.body);
  });
});

describe('dictation', () => {
  const box = () =>
    screen.getByPlaceholderText<HTMLTextAreaElement>('Message the agent…');
  const mic = () => screen.getByRole('button', { name: 'Dictate' });
  const recognition = () => {
    const [first] = FakeRecognition.instances;
    if (!first) throw new Error('no recognition started');
    return first;
  };

  it('draws no mic where the browser has no speech recognition', () => {
    mount(chatModel());
    expect(screen.queryByRole('button', { name: 'Dictate' })).toBeNull();
  });

  it('starts one utterance on a tap, in the browser language, and stops on a second', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    expect(mic().getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(mic());
    const r = recognition();
    expect(r.start).toHaveBeenCalledTimes(1);
    expect(r.lang).toBe(navigator.language);
    expect(r.interimResults).toBe(true);
    expect(r.continuous).toBe(false);
    expect(mic().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(mic());
    expect(r.stop).toHaveBeenCalledTimes(1);
    expect(mic().getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the interim words, then appends the final ones to what was typed with a space', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.change(box(), { target: { value: 'Draft a ticket:' } });
    fireEvent.click(mic());
    act(() => recognition().hear({ said: 'fix the', final: false }));
    expect(screen.getByText('fix the')).not.toBeNull();
    expect(box().value).toBe('Draft a ticket:');
    act(() => recognition().hear({ said: 'fix the search', final: true }));
    expect(box().value).toBe('Draft a ticket: fix the search');
    expect(screen.queryByText('fix the')).toBeNull();
  });

  it('fills an empty box without a leading space', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().hear({ said: 'hello', final: true }));
    expect(box().value).toBe('hello');
  });

  it('says the microphone is off when the browser refuses it, and a short note for other errors', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().fail('not-allowed'));
    expect(screen.getByRole('alert').textContent).toBe(
      'Microphone access is off for the desk'
    );
    fireEvent.click(mic());
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => FakeRecognition.instances[1]?.fail('network'));
    expect(screen.getByRole('alert').textContent).toBe(
      'Dictation stopped, try again'
    );
  });

  it('is disabled when the thread cannot be posted to', () => {
    stubDom(false, { speech: true });
    mount(chatModel({ canPost: false }));
    expect(mic().hasAttribute('disabled')).toBe(true);
  });

  it('ignores silence and a stop by the page', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().fail('no-speech'));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(mic());
    act(() => FakeRecognition.instances[1]?.fail('aborted'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says dictation is unavailable, not that the microphone is off, when the service is refused', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().fail('service-not-allowed'));
    expect(screen.getByRole('alert').textContent).toBe(
      "Dictation isn't available here; use the keyboard's dictation"
    );
  });

  it('clears its error on the next result', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().fail('network'));
    expect(screen.getByRole('alert')).not.toBeNull();
    fireEvent.click(mic());
    act(() => FakeRecognition.instances[1]?.hear({ said: 'hi', final: false }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clears its error when a message is sent', async () => {
    stubDom(false, { speech: true });
    const h = mount(chatModel());
    fireEvent.click(mic());
    act(() => recognition().fail('network'));
    fireEvent.change(box(), { target: { value: 'Hello' } });
    fireEvent.submit(box().closest('form') as HTMLFormElement);
    await waitFor(() => expect(h.onSend).toHaveBeenCalledWith('Hello'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a mic refusal ahead of the note of a failed send', () => {
    stubDom(false, { speech: true });
    mount(chatModel({ sendNote: 'The message was not sent.' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'The message was not sent.'
    );
    fireEvent.click(mic());
    act(() => recognition().fail('not-allowed'));
    expect(screen.getByRole('alert').textContent).toBe(
      'Microphone access is off for the desk'
    );
  });

  it('cannot send while listening, and can again once the words have landed', () => {
    stubDom(false, { speech: true });
    mount(chatModel());
    fireEvent.change(box(), { target: { value: 'Hello' } });
    fireEvent.click(mic());
    const send = screen.getByRole('button', { name: 'Listening…' });
    expect(send.hasAttribute('disabled')).toBe(true);
    act(() => recognition().hear({ said: 'world', final: true }));
    act(() => recognition().onend?.());
    expect(
      screen.getByRole('button', { name: 'Submit' }).hasAttribute('disabled')
    ).toBe(false);
    expect(box().value).toBe('Hello world');
  });

  it('stops by itself when the thread can no longer be posted to, with no grace for late words', () => {
    stubDom(false, { speech: true });
    FakeRecognition.endsOnStop = false;
    const chat = chatModel();
    const h = handlers();
    const { rerender } = render(<ChatPage chat={chat} now={NOW} {...h} />);
    fireEvent.click(mic());
    const r = recognition();
    const onresult = r.onresult;
    rerender(<ChatPage chat={{ ...chat, canPost: false }} now={NOW} {...h} />);
    expect(r.stop).toHaveBeenCalledTimes(1);
    expect(r.abort).toHaveBeenCalledTimes(1);
    expect(mic().hasAttribute('disabled')).toBe(true);
    act(() =>
      onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: 'late' } }]
      })
    );
    expect(box().value).toBe('');
  });

  describe('with a recognition that never ends after a stop, as iOS WebKit', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      stubDom(false, { speech: true });
      FakeRecognition.endsOnStop = false;
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('stops on the second tap at once, and the next tap starts a fresh recording that fills the box', () => {
      mount(chatModel());
      fireEvent.click(mic());
      fireEvent.click(mic());
      expect(recognition().stop).toHaveBeenCalledTimes(1);
      expect(mic().getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(mic());
      const second = FakeRecognition.instances[1];
      expect(second?.start).toHaveBeenCalledTimes(1);
      expect(mic().getAttribute('aria-pressed')).toBe('true');
      act(() => second?.hear({ said: 'hello', final: true }));
      expect(box().value).toBe('hello');
    });

    it('keeps the last final words that arrive within the grace, but not interim ones', () => {
      mount(chatModel());
      fireEvent.click(mic());
      act(() => recognition().hear({ said: 'fix the', final: false }));
      fireEvent.click(mic());
      expect(screen.queryByText('fix the')).toBeNull();
      act(() => vi.advanceTimersByTime(DICTATION_GRACE_MS - 100));
      act(() =>
        recognition().hear(
          { said: 'fix the search', final: true },
          { said: 'and', final: false }
        )
      );
      expect(box().value).toBe('fix the search');
      expect(screen.queryByText('and')).toBeNull();
    });

    it('aborts the silent recognition after the grace, and its later events change nothing', () => {
      mount(chatModel());
      fireEvent.click(mic());
      const r = recognition();
      // Held as the browser holds them, past the hook dropping them
      const { onresult, onerror } = r;
      fireEvent.click(mic());
      // An error within the grace is the stopped recording's, not news
      act(() => onerror?.({ error: 'network' }));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(r.abort).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(DICTATION_GRACE_MS));
      expect(r.abort).toHaveBeenCalledTimes(1);
      act(() =>
        onresult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: 'late' } }]
        })
      );
      expect(box().value).toBe('');
    });

    it('cannot send within the grace, and can once it ends', () => {
      mount(chatModel());
      fireEvent.change(box(), { target: { value: 'Hello' } });
      fireEvent.click(mic());
      fireEvent.click(mic());
      const send = () => screen.getByRole('button', { name: 'Submit' });
      expect(send().hasAttribute('disabled')).toBe(true);
      act(() => vi.advanceTimersByTime(DICTATION_GRACE_MS));
      expect(send().hasAttribute('disabled')).toBe(false);
    });

    it('lets no late end of an old recording clear a newer one', () => {
      mount(chatModel());
      fireEvent.click(mic());
      const first = recognition();
      const onend = first.onend;
      fireEvent.click(mic());
      fireEvent.click(mic());
      // A newer recording ends the last one's grace
      expect(first.abort).toHaveBeenCalledTimes(1);
      act(() => onend?.());
      expect(mic().getAttribute('aria-pressed')).toBe('true');
      act(() =>
        FakeRecognition.instances[1]?.hear({ said: 'hi', final: true })
      );
      expect(box().value).toBe('hi');
    });

    it('ends a recording still waiting on the permission prompt on the next tap', () => {
      mount(chatModel());
      fireEvent.click(mic());
      // No result and no end while the prompt is open
      fireEvent.click(mic());
      expect(mic().getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(mic());
      expect(FakeRecognition.instances).toHaveLength(2);
    });
  });
});
