// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChatThread } from './chat';
import { type AskItem, askText } from './chat-pins';
import { chatModel, createChatActions } from './chat-store';
import type { CommandRowLike } from './commands';
import { DAY_MS } from './format';
import { type DeskState, createState } from './state';
import { draftState } from './view/chat';

const URL_ = 'https://abcdefghij0123456789.supabase.co';
const A = '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e6f';
const B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const NOW = Date.parse('2026-12-22T12:00:00Z');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const thread = (id: string, updated: string, status = 'open'): ChatThread => ({
  id,
  title: `thread ${id.slice(0, 4)}`,
  status,
  labels: [],
  created_at: '2026-12-20T09:00:00Z',
  updated_at: updated,
  reopened_at: null
});

type Stored = {
  id: number;
  thread: string;
  at: string;
  kind: string;
  actor: string | null;
  body: unknown;
};

const stored = (
  id: number,
  kind: string,
  body: unknown,
  threadId = A
): Stored => ({
  id,
  thread: threadId,
  at: '2026-12-22T10:00:00Z',
  kind,
  actor: kind === 'user-text' ? 'mac' : null,
  body
});

/** A desk-chat and desk-command stand-in that records what it was sent */
const setup = (
  options: { page?: number; commandStatus?: 'pending' | 'refused' } = {}
) => {
  const server = {
    threads: new Map<string, ChatThread>(),
    events: [] as Stored[],
    page: options.page ?? 500,
    nextEvent: 100,
    chatCalls: [] as Record<string, unknown>[],
    commands: [] as { host: string; kind: string; args: unknown }[],
    postStatus: 201,
    postError: 'refused',
    /** Set to make close, reopen, label and search answer 400, as before the function is deployed */
    notDeployed: false,
    hits: [] as { thread: string; event: number; at: string; snippet: string }[]
  };
  const fetch = vi.fn<typeof globalThis.fetch>((url, init) => {
    const body: Record<string, unknown> = JSON.parse(String(init?.body));
    if (String(url).endsWith('/desk-command')) {
      server.commands.push({
        host: String(body.host),
        kind: String(body.kind),
        args: body.args
      });
      return Promise.resolve(
        json(200, {
          id: 500 + server.commands.length,
          status: options.commandStatus ?? 'pending',
          note: options.commandStatus === 'refused' ? 'not now' : null
        })
      );
    }
    server.chatCalls.push(body);
    if (body.action === 'post') {
      if (server.postStatus !== 201)
        return Promise.resolve(
          json(server.postStatus, { error: server.postError })
        );
      const id = typeof body.thread === 'string' ? body.thread : B;
      const event = ++server.nextEvent;
      server.events.push(
        stored(event, 'user-text', { text: String(body.text) }, id)
      );
      const row =
        server.threads.get(id) ?? thread(id, '2026-12-22T11:00:00.000Z');
      server.threads.set(id, row);
      return Promise.resolve(json(201, { thread: id, event }));
    }
    if (
      server.notDeployed &&
      ['close', 'reopen', 'label', 'search'].includes(String(body.action))
    )
      return Promise.resolve(json(400, { error: 'Bad action' }));
    if (body.action === 'search')
      return Promise.resolve(json(200, { hits: server.hits }));
    const id = String(body.thread);
    const row = server.threads.get(id);
    if (!row) return Promise.resolve(json(404, { error: 'no such thread' }));
    if (
      body.action === 'close' ||
      body.action === 'reopen' ||
      body.action === 'label'
    ) {
      const next: ChatThread =
        body.action === 'close'
          ? { ...row, status: 'closed' }
          : body.action === 'reopen'
            ? {
                ...row,
                status: 'open',
                reopened_at: '2026-12-22T11:30:00.000Z'
              }
            : { ...row, labels: (body.labels as string[]).slice().sort() };
      server.threads.set(id, next);
      return Promise.resolve(json(200, { thread: next }));
    }
    const after = typeof body.after === 'number' ? body.after : 0;
    const rows = server.events
      .filter((e) => e.thread === id && e.id > after)
      .sort((a, b) => a.id - b.id);
    return Promise.resolve(
      json(200, {
        thread: row,
        events: rows.slice(0, server.page),
        more: rows.length > server.page
      })
    );
  });
  const state: DeskState = createState();
  state.controls.target = { supabaseUrl: URL_, controlToken: 'tok', fetch };
  const render = vi.fn();
  const actions = createChatActions({ state, render, host: () => 'nuc' });
  /** The list the page's watch delivers */
  const deliver = () => {
    state.data.chatThreads = [...server.threads.values()].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
    actions.sync();
  };
  const idle = () =>
    vi.waitFor(() => {
      expect(state.chat.loading.size).toBe(0);
    });
  const model = () => chatModel(state, NOW);
  return { server, state, actions, render, fetch, deliver, idle, model };
};

const reads = (s: ReturnType<typeof setup>) =>
  s.server.chatCalls.filter((c) => c.action === 'read');

describe('the chat without a control token', () => {
  it('lists the threads but reads and posts nothing', async () => {
    const s = setup();
    s.state.controls.target = null;
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.deliver();
    s.actions.select(A);
    expect(await s.actions.send('hi')).toBe(false);
    expect(s.fetch).not.toHaveBeenCalled();
    const m = s.model();
    expect(m.available).toBe(false);
    expect(m.canPost).toBe(false);
    expect(m.threads?.map((t) => t.id)).toEqual([A]);
    expect(m.selected?.id).toBe(A);
    expect(m.items).toEqual([]);
  });
});

describe('showing a thread', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.server.events.push(
      stored(1, 'user-text', { text: 'hi' }),
      stored(2, 'agent-text', { text: 'hello' })
    );
    s.deliver();
  });

  it('reads its events when it is chosen', async () => {
    s.actions.select(A);
    expect(s.model().loading).toBe(true);
    await s.idle();
    const m = s.model();
    expect(m.items.map((e) => e.id)).toEqual([1, 2]);
    expect(m.loading).toBe(false);
    expect(m.readError).toBeNull();
    expect(reads(s)).toEqual([{ action: 'read', thread: A }]);
  });

  it('pages on `more`, each read after the last event', async () => {
    s = setup({ page: 2 });
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    for (let i = 1; i <= 5; i++)
      s.server.events.push(stored(i, 'agent-text', { text: `m${i}` }));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
    expect(reads(s).map((c) => c.after)).toEqual([undefined, 2, 4]);
  });

  it('reads again after the last event on every list refresh, whether or not its row looks moved', async () => {
    s.actions.select(A);
    await s.idle();
    s.deliver();
    await s.idle();
    s.deliver();
    await s.idle();
    expect(reads(s).map((c) => c.after)).toEqual([undefined, 2, 2]);
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2]);
  });

  it('finds an event that left the row’s updated_at as it was', async () => {
    s.actions.select(A);
    await s.idle();
    s.server.events.push(stored(3, 'agent-text', { text: 'same millisecond' }));
    s.deliver();
    await s.idle();
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2, 3]);
  });

  it('keeps one read in flight, and goes round once more for refreshes that came meanwhile', async () => {
    s.actions.select(A);
    s.deliver();
    s.deliver();
    await s.idle();
    expect(reads(s).map((c) => c.after)).toEqual([undefined, 2]);
  });

  it('reads again after the last event when its row moves', async () => {
    s.actions.select(A);
    await s.idle();
    s.server.events.push(stored(3, 'agent-text', { text: 'more' }));
    s.server.threads.set(A, thread(A, '2026-12-22T10:05:00.000Z'));
    s.deliver();
    await s.idle();
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(reads(s).map((c) => c.after)).toEqual([undefined, 2]);
  });

  it('keeps one event per id when a read overlaps what is loaded', async () => {
    s.actions.select(A);
    await s.idle();
    // The server holds the same rows again, as when an `after` read races a post
    s.server.events.push(stored(2, 'agent-text', { text: 'hello (edited)' }));
    s.server.threads.set(A, thread(A, '2026-12-22T10:05:00.000Z'));
    s.state.chat.events.set(A, (s.state.chat.events.get(A) ?? []).slice(0, 1));
    s.deliver();
    await s.idle();
    const ids = s.model().items.map((e) => e.id);
    expect(ids).toEqual([1, 2]);
  });

  it('reads once more when its row moves during a read', async () => {
    s.actions.select(A);
    s.server.events.push(stored(3, 'agent-text', { text: 'late' }));
    s.server.threads.set(A, thread(A, '2026-12-22T10:05:00.000Z'));
    s.deliver();
    await s.idle();
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2, 3]);
  });

  it('reads only the thread on show', async () => {
    s.server.threads.set(B, thread(B, '2026-12-22T10:30:00.000Z'));
    s.actions.select(A);
    await s.idle();
    s.server.threads.set(B, thread(B, '2026-12-22T10:40:00.000Z'));
    s.deliver();
    await s.idle();
    expect(reads(s).every((c) => c.thread === A)).toBe(true);
  });

  it('reads from the chat state the desk holds now, not the one it had when the actions were made', async () => {
    s.state.chat = { ...s.state.chat, events: new Map() };
    s.actions.select(A);
    await s.idle();
    expect(s.model().items.map((e) => e.id)).toEqual([1, 2]);
  });

  it('says why a read failed', async () => {
    s.server.threads.delete(A);
    s.actions.select(A);
    await s.idle();
    expect(s.model().readError).toBe('The thread no longer exists.');
  });

  it('shows the thread a read named before the list delivers it', async () => {
    s.state.data.chatThreads = [];
    s.actions.select(A);
    await s.idle();
    expect(s.model().selected?.id).toBe(A);
  });
});

describe('posting', () => {
  it('starts a thread with no thread on show, then shows it and reads it', async () => {
    const s = setup();
    expect(await s.actions.send('  first line\nmore  ')).toBe(true);
    expect(s.server.chatCalls[0]).toEqual({
      action: 'post',
      thread: null,
      text: 'first line\nmore'
    });
    expect(s.state.chat.selected).toBe(B);
    await s.idle();
    expect(s.model().items.map((e) => e.kind)).toEqual(['user-text']);
    expect(s.model().sendNote).toBeNull();
  });

  it('posts to the thread on show', async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    expect(await s.actions.send('again')).toBe(true);
    expect(s.server.chatCalls.filter((c) => c.action === 'post')).toEqual([
      { action: 'post', thread: A, text: 'again' }
    ]);
    expect(s.state.chat.selected).toBe(A);
  });

  it('sends nothing for blank text or a second post in flight', async () => {
    const s = setup();
    expect(await s.actions.send('   ')).toBe(false);
    const first = s.actions.send('one');
    expect(await s.actions.send('two')).toBe(false);
    await first;
    expect(s.server.chatCalls.filter((c) => c.action === 'post')).toHaveLength(
      1
    );
  });

  it('refuses text over the limit and a closed thread before sending', async () => {
    const s = setup();
    expect(await s.actions.send('x'.repeat(8001))).toBe(false);
    expect(s.model().sendNote).toContain('8000');
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z', 'closed'));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    expect(s.model().closed).toBe(true);
    expect(s.model().canPost).toBe(false);
    expect(await s.actions.send('hello?')).toBe(false);
    expect(s.model().sendNote).toBe('The thread is closed. Start a new one.');
    expect(s.server.chatCalls.some((c) => c.action === 'post')).toBe(false);
  });

  it('says what the function refused', async () => {
    const s = setup();
    s.server.postStatus = 409;
    s.server.postError = 'empty message';
    expect(await s.actions.send('hi')).toBe(false);
    expect(s.model().sendNote).toBe('empty message');
    expect(s.model().sending).toBe(false);
    expect(s.state.chat.selected).toBeNull();
  });

  it('closes the thread on show at once when the function says it is closed', async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    expect(s.model().canPost).toBe(true);
    s.server.postStatus = 409;
    s.server.postError = 'the thread is closed';
    expect(await s.actions.send('hi')).toBe(false);
    expect(s.model().sendNote).toBe('The thread is closed.');
    expect(s.model().closed).toBe(true);
    expect(s.model().canPost).toBe(false);
    expect(s.model().selected?.status).toBe('closed');
  });

  it('keeps the composer for any other refusal', async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    s.server.postStatus = 409;
    s.server.postError = 'empty message';
    await s.actions.send('hi');
    expect(s.model().closed).toBe(false);
    expect(s.model().canPost).toBe(true);
  });

  it('leaves the thread the viewer moved to meanwhile on show', async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    const sending = s.actions.send('new thread');
    s.actions.select(A);
    await sending;
    expect(s.state.chat.selected).toBe(A);
  });
});

describe('filing a draft', () => {
  const draft = stored(7, 'ticket-draft', {
    title: 'Fix it',
    description: 'Do',
    ready: false
  });

  const shown = async (options?: Parameters<typeof setup>[0]) => {
    const s = setup(options);
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.server.events.push(
      stored(6, 'agent-text', { text: 'here is a draft' }),
      draft,
      stored(8, 'agent-text', { text: 'not a draft' })
    );
    s.state.data.deskCommands = [];
    s.deliver();
    s.actions.select(A);
    await s.idle();
    return s;
  };

  it('sends chat-file with the thread and the draft’s event id', async () => {
    const s = await shown();
    // The reply's stand-in row is stamped with the clock, which the model reads at NOW
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      await s.actions.file(7);
    } finally {
      vi.useRealTimers();
    }
    expect(s.server.commands).toEqual([
      { host: 'nuc', kind: 'chat-file', args: { thread: A, event: 7 } }
    ]);
    expect(s.model().acts.get(7)).toEqual({
      state: 'sent',
      status: 'pending',
      note: null
    });
    // The reply stands in for its row, so the draft reads as filing at once
    expect(s.model().filed.get('7')).toEqual({ state: 'pending' });
  });

  it('keeps a draft filed long ago as filed', async () => {
    const s = await shown();
    const longAgo: CommandRowLike = {
      id: 1,
      at: '2026-11-01T10:00:00Z',
      args: { thread: A, event: 7 },
      host: 'nuc',
      kind: 'chat-file',
      status: 'applied',
      applied_at: '2026-11-01T10:00:05Z',
      note: null
    };
    s.state.data.deskCommands = [longAgo];
    const m = s.model();
    expect(draftState(7, m.filed, m.acts)).toEqual({ state: 'filed' });
  });

  it('shows a refusal that came as a row over the press that sent it, with the button back', async () => {
    const s = await shown();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      await s.actions.file(7);
    } finally {
      vi.useRealTimers();
    }
    s.state.data.deskCommands = (s.state.data.deskCommands ?? []).map((r) => ({
      ...r,
      status: 'refused',
      note: 'Linear said no'
    }));
    const m = s.model();
    expect(draftState(7, m.filed, m.acts)).toEqual({
      state: 'refused',
      note: 'Linear said no'
    });
  });

  it('files only a ticket draft of the thread on show', async () => {
    const s = await shown();
    await s.actions.file(8);
    await s.actions.file(999);
    expect(s.server.commands).toEqual([]);
  });

  it('shows a refusal beside the draft', async () => {
    const s = await shown({ commandStatus: 'refused' });
    await s.actions.file(7);
    expect(s.model().acts.get(7)).toEqual({
      state: 'refused',
      note: 'not now'
    });
  });

  it('says it cannot send without a host', async () => {
    const s = await shown();
    const actions = createChatActions({
      state: s.state,
      render: s.render,
      host: () => undefined
    });
    await actions.file(7);
    expect(s.server.commands).toEqual([]);
    expect(s.model().acts.get(7)).toEqual({
      state: 'refused',
      note: 'The desk cannot send commands now.'
    });
  });
});

describe('applying a ticket edit', () => {
  const edit = stored(7, 'ticket-edit', {
    ticket: 'COD-12',
    field: 'title',
    before: 'Old',
    after: 'New',
    why: null
  });

  const shown = async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.server.events.push(
      stored(8, 'agent-text', { text: 'not an edit' }),
      edit
    );
    s.state.data.deskCommands = [];
    s.deliver();
    s.actions.select(A);
    await s.idle();
    return s;
  };

  it('sends chat-edit with the thread and the edit’s event id', async () => {
    const s = await shown();
    await s.actions.applyEdit(7);
    expect(s.server.commands).toEqual([
      { host: 'nuc', kind: 'chat-edit', args: { thread: A, event: 7 } }
    ]);
  });

  it('applies only a ticket edit of the thread on show', async () => {
    const s = await shown();
    await s.actions.applyEdit(8);
    await s.actions.applyEdit(999);
    expect(s.server.commands).toEqual([]);
  });
});

describe('pressing a command proposal', () => {
  const proposal = (id: number, kind: string, args: unknown) =>
    stored(id, 'command-proposal', { kind, args, why: 'stuck' });

  const shown = async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.server.events.push(
      proposal(1, 'merge', { ticket: 'COD-12', pr: 340 }),
      proposal(2, 'merge', { ticket: 'COD-12' }),
      proposal(3, 'reboot', {}),
      proposal(4, 'gate', { tenant: 'acme', action: 'close' }),
      proposal(5, 'drop', { ticket: 'COD-12', item: ' one line ', note: '' })
    );
    s.state.data.deskCommands = [];
    s.deliver();
    s.actions.select(A);
    await s.idle();
    return s;
  };

  it('sends a proposal the function’s rules take, with the args they store', async () => {
    const s = await shown();
    await s.actions.press(1);
    await s.actions.press(4);
    await s.actions.press(5);
    expect(s.server.commands).toEqual([
      { host: 'nuc', kind: 'merge', args: { ticket: 'COD-12', pr: 340 } },
      { host: 'nuc', kind: 'gate', args: { tenant: 'acme', action: 'close' } },
      {
        host: 'nuc',
        kind: 'drop',
        args: { ticket: 'COD-12', item: 'one line', note: null }
      }
    ]);
    expect(s.model().acts.get(1)).toMatchObject({ state: 'sent' });
    expect(s.state.data.deskCommands?.map((r) => r.kind)).toEqual([
      'merge',
      'gate',
      'drop'
    ]);
  });

  const row = (over: Partial<CommandRowLike>): CommandRowLike => ({
    id: 900,
    at: '2026-12-22T10:05:00Z',
    args: { pr: 340, ticket: 'COD-12' },
    host: 'nuc',
    kind: 'merge',
    status: 'pending',
    applied_at: null,
    note: null,
    ...over
  });

  it('shows a proposal sent from another device, or before a reload, from its row', async () => {
    const s = await shown();
    expect(s.model().proposals.get(1)).toEqual({ state: 'open' });
    s.state.data.deskCommands = [row({})];
    expect(s.model().proposals.get(1)).toEqual({ state: 'pending' });
    s.state.data.deskCommands = [
      row({
        status: 'applied',
        applied_at: '2026-12-22T10:06:00Z',
        note: 'merged'
      })
    ];
    expect(s.model().proposals.get(1)).toEqual({
      state: 'applied',
      note: 'merged'
    });
    expect(s.model().proposals.get(4)).toEqual({ state: 'open' });
  });

  it('follows the press until its row arrives, then shows a refusal by the scheduler', async () => {
    const s = await shown();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      await s.actions.press(1);
    } finally {
      vi.useRealTimers();
    }
    expect(s.model().proposals.get(1)).toEqual({ state: 'pending' });
    s.state.data.deskCommands = (s.state.data.deskCommands ?? []).map((r) => ({
      ...r,
      status: 'refused',
      applied_at: '2026-12-22T11:55:00Z',
      note: 'PR is not green'
    }));
    expect(s.model().proposals.get(1)).toEqual({
      state: 'refused',
      note: 'PR is not green'
    });
  });

  it('shows a proposal over a day old, with no row, as stale', async () => {
    const s = await shown();
    const later = chatModel(s.state, NOW + DAY_MS);
    expect(later.proposals.get(1)).toEqual({ state: 'stale' });
    expect(later.proposals.get(2)).toEqual({ state: 'open' });
  });

  it('sends nothing for args the rules refuse, and says why', async () => {
    const s = await shown();
    await s.actions.press(2);
    expect(s.server.commands).toEqual([]);
    expect(s.model().acts.get(2)).toEqual({
      state: 'refused',
      note: 'merge takes a ticket and a PR number'
    });
  });

  it('sends nothing for a kind that is no proposal kind', async () => {
    const s = await shown();
    await s.actions.press(3);
    expect(s.server.commands).toEqual([]);
    expect(s.model().acts.get(3)).toEqual({
      state: 'refused',
      note: 'Bad kind'
    });
  });

  it('presses only a proposal of the thread on show', async () => {
    const s = await shown();
    await s.actions.press(404);
    expect(s.server.commands).toEqual([]);
    expect(s.model().acts.size).toBe(0);
  });

  it('hides a dismissed proposal on this device only', async () => {
    const s = await shown();
    s.actions.dismiss(1);
    expect(s.model().dismissed.has(1)).toBe(true);
    expect(s.model().dismissed.has(2)).toBe(false);
    expect(s.server.commands).toEqual([]);
  });
});

describe('closing, reopening and labelling', () => {
  const shown = async (status = 'open') => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z', status));
    s.deliver();
    s.actions.select(A);
    await s.idle();
    return s;
  };

  it('closes the thread on show at once from the row the function answers with', async () => {
    const s = await shown();
    expect(s.model().canPost).toBe(true);
    await s.actions.close();
    expect(s.server.chatCalls.at(-1)).toEqual({ action: 'close', thread: A });
    expect(s.model().closed).toBe(true);
    expect(s.model().canPost).toBe(false);
    expect(s.model().threads?.[0].status).toBe('closed');
    expect(s.model().busy).toBe(false);
    expect(s.model().actionNote).toBeNull();
  });

  it('reopens a closed thread, clearing the closed mark a refused post left', async () => {
    const s = await shown();
    s.server.postStatus = 409;
    s.server.postError = 'the thread is closed';
    await s.actions.send('hi');
    expect(s.model().closed).toBe(true);
    // The row says open still, but the mark held it closed; the reopen's row replaces both
    await s.actions.reopen();
    expect(s.server.chatCalls.at(-1)).toEqual({ action: 'reopen', thread: A });
    expect(s.state.chat.closed.has(A)).toBe(false);
    expect(s.model().closed).toBe(false);
    expect(s.model().canPost).toBe(true);
    expect(s.model().selected?.reopened_at).toBe('2026-12-22T11:30:00.000Z');
  });

  it('reopens a thread that closed after 7 days', async () => {
    const s = await shown('closed');
    expect(s.model().canPost).toBe(false);
    await s.actions.reopen();
    expect(s.model().closed).toBe(false);
    expect(s.model().canPost).toBe(true);
  });

  it('sets the whole label list, normalized, and shows the row’s labels', async () => {
    const s = await shown();
    expect(await s.actions.label(['  Docs ', 'bug', 'docs'])).toBe(true);
    expect(s.server.chatCalls.at(-1)).toEqual({
      action: 'label',
      thread: A,
      labels: ['bug', 'docs']
    });
    expect(s.model().selected?.labels).toEqual(['bug', 'docs']);
    expect(s.model().threads?.[0].labels).toEqual(['bug', 'docs']);
  });

  it('refuses labels the table would, before sending, and says why', async () => {
    const s = await shown();
    expect(await s.actions.label(['Not a label!'])).toBe(false);
    expect(
      await s.actions.label(Array.from({ length: 9 }, (_, i) => `l${i}`))
    ).toBe(false);
    expect(s.server.chatCalls.some((c) => c.action === 'label')).toBe(false);
    expect(s.model().actionNote).toContain('at most 8 labels');
  });

  it('shows a refused change as a note and leaves the thread as it was', async () => {
    const s = await shown();
    s.server.notDeployed = true;
    await s.actions.close();
    expect(s.model().actionNote).toBe('Bad action');
    expect(s.model().closed).toBe(false);
    expect(s.model().busy).toBe(false);
    expect(await s.actions.label(['bug'])).toBe(false);
  });

  it('says when the thread is gone', async () => {
    const s = await shown();
    s.server.threads.delete(A);
    await s.actions.close();
    expect(s.model().actionNote).toBe('The thread no longer exists.');
  });

  it('changes nothing with no thread on show or no control token', async () => {
    const s = setup();
    await s.actions.close();
    expect(await s.actions.label(['bug'])).toBe(false);
    s.state.controls.target = null;
    s.state.chat.selected = A;
    await s.actions.reopen();
    expect(s.fetch).not.toHaveBeenCalled();
  });
});

describe('searching messages', () => {
  const hit = {
    thread: A,
    event: 3,
    at: '2026-12-22T10:00:00Z',
    snippet: 'the moon health check'
  };

  it('asks for a query of 2 characters or more and keeps the hits', async () => {
    const s = setup();
    s.server.hits = [hit];
    await s.actions.search('  moon ');
    expect(s.server.chatCalls).toEqual([{ action: 'search', query: 'moon' }]);
    expect(s.model().search).toEqual({
      query: 'moon',
      hits: [hit],
      loading: false,
      error: null
    });
  });

  it('calls nothing for a short query, and clears the hits', async () => {
    const s = setup();
    s.server.hits = [hit];
    await s.actions.search('moon');
    await s.actions.search('m');
    expect(s.server.chatCalls).toHaveLength(1);
    expect(s.model().search.hits).toEqual([]);
    expect(s.model().search.query).toBe('m');
  });

  it('does not ask twice for the same query', async () => {
    const s = setup();
    await s.actions.search('moon');
    await s.actions.search('moon ');
    expect(s.server.chatCalls).toHaveLength(1);
  });

  it('shows a loading state, then the answer of the newest query only', async () => {
    const s = setup();
    s.server.hits = [hit];
    const first = s.actions.search('moon');
    expect(s.model().search.loading).toBe(true);
    const second = s.actions.search('moons');
    await Promise.all([first, second]);
    expect(s.model().search.query).toBe('moons');
    expect(s.model().search.loading).toBe(false);
  });

  it('shows an error when the function is not deployed, and tries again for the same query', async () => {
    const s = setup();
    s.server.notDeployed = true;
    await s.actions.search('moon');
    expect(s.model().search.error).toBe('Bad action');
    expect(s.model().search.hits).toEqual([]);
    s.server.notDeployed = false;
    s.server.hits = [hit];
    await s.actions.search('moon');
    expect(s.model().search.error).toBeNull();
    expect(s.model().search.hits).toEqual([hit]);
  });

  it('searches nothing without a control token', async () => {
    const s = setup();
    s.state.controls.target = null;
    await s.actions.search('moon');
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.model().search.hits).toEqual([]);
  });
});

describe('a thread asked from an item', () => {
  const ITEM: AskItem = {
    id: 'COD-123',
    title: 'Fix the thing',
    kind: 'Your review',
    why: 'Waiting on you'
  };

  beforeEach(() => {
    localStorage.clear();
  });

  it('pins the item on the new thread before and after its first message', async () => {
    const s = setup();
    s.actions.ask(ITEM);
    expect(s.model().selectedId).toBeNull();
    expect(s.model().pin).toEqual(ITEM);
    expect(await s.actions.send(askText(ITEM))).toBe(true);
    expect(s.model().selectedId).toBe(B);
    expect(s.model().pin).toEqual(ITEM);
    // The post is as before: no field for the item
    expect(s.server.chatCalls[0]).toEqual({
      action: 'post',
      thread: null,
      text: 'About COD-123 · Fix the thing (Your review): Waiting on you'
    });
  });

  it('keeps a second Ask pending while the first message is posting', async () => {
    const s = setup();
    const SECOND: AskItem = { ...ITEM, id: 'COD-456', title: 'Another' };
    s.actions.ask(ITEM);
    const sending = s.actions.send(askText(ITEM));
    s.actions.ask(SECOND);
    expect(await sending).toBe(true);
    expect(s.state.chat.pins.get(B)).toEqual(ITEM);
    expect(s.state.chat.pending).toEqual(SECOND);
    expect(s.state.chat.selected).toBeNull();
  });

  it('keeps each pin to its own thread', async () => {
    const s = setup();
    s.server.threads.set(A, thread(A, '2026-12-22T10:00:00.000Z'));
    s.actions.ask(ITEM);
    await s.actions.send('hello');
    s.actions.select(A);
    expect(s.model().pin).toBeNull();
    s.actions.select(B);
    expect(s.model().pin).toEqual(ITEM);
  });

  it('drops the item when the viewer opens a plain new thread instead', async () => {
    const s = setup();
    s.actions.ask(ITEM);
    s.actions.select(null);
    expect(s.model().pin).toBeNull();
    await s.actions.send('hello');
    expect(s.model().pin).toBeNull();
  });

  it('keeps the pin after a reload', async () => {
    const s = setup();
    s.actions.ask(ITEM);
    await s.actions.send('hello');
    const reloaded = setup();
    reloaded.actions.select(B);
    expect(reloaded.model().pin).toEqual(ITEM);
  });

  it('starts without pins when storage holds junk', () => {
    localStorage.setItem('aq-chat-pins', '[["x",{"id":1}]');
    const s = setup();
    s.actions.select(B);
    expect(s.model().pin).toBeNull();
  });

  it('pins nothing for a refused first message', async () => {
    const s = setup();
    s.server.postStatus = 400;
    s.actions.ask(ITEM);
    expect(await s.actions.send('hello')).toBe(false);
    expect(s.model().pin).toEqual(ITEM);
    expect(localStorage.getItem('aq-chat-pins')).toBeNull();
  });
});
