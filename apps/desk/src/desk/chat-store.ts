// The desk chat's actions and model over the desk state: which thread is on show, reading its events
// (again after the last event whenever the thread list refreshes), posting, filing a draft and pressing a command proposal

import type { Json } from '../supabase.types';

import {
  type ChatItem,
  type ChatThread,
  isClosed,
  lastChatEventId,
  mergeChatEvents
} from './chat';
import {
  ChatError,
  closeChat,
  labelChat,
  postChat,
  readChat,
  reopenChat,
  searchChat
} from './chat-client';
import {
  CHAT_LABELS_MAX,
  CHAT_SEARCH_MAX,
  CHAT_SEARCH_MIN,
  CHAT_TEXT_MAX,
  normalizeChatLabels
} from './chat-limits';
import { type AskItem, readPins, writePins } from './chat-pins';
import { checkProposal } from './command-args';
import {
  type ChatFileState,
  CommandError,
  type CommandRowLike,
  chatFileCommandStates,
  sendCommand
} from './commands';
import type { Device } from './device';
import type { ChatAct, ChatSearchUi, DeskState } from './state';
import {
  type ChatSource,
  type ProposalState,
  type SentryLookup,
  chatSource,
  proposalState
} from './view/chat';
import type { NotReadyCard } from './view/deck';
import type { ReelCard } from './view/reel';

/** The reel's cards, the Not ready deck's and the Sentry rows, read only for a thread that names a ticket, and the device that decides which page exists */
export type SourceLookup = {
  device: Device;
  reel: () => readonly Pick<ReelCard, 'ticket'>[];
  deck: () => readonly Pick<NotReadyCard, 'ticket'>[];
  sentry?: SentryLookup;
};

/** What the page needs to know to draw the chat */
export type ChatModel = {
  /** Reading and posting need a control token; without one only the thread list shows */
  available: boolean;
  /** The threads, newest message first; null before they load */
  threads: readonly ChatThread[] | null;
  /** The thread on show; null for a new one, or while the list has not delivered it */
  selected: ChatThread | null;
  selectedId: string | null;
  /** Where the ticket the thread on show is titled with lives on the desk; null for none, or without the lookup */
  source: ChatSource | null;
  /** The item the thread on show (or the new one) was asked about, pinned at its top */
  pin: AskItem | null;
  /** The events of the thread on show, oldest first */
  items: readonly ChatItem[];
  /** The thread on show is being read */
  loading: boolean;
  /** Why the last read of it failed; null when it did not */
  readError: string | null;
  /** The thread on show has closed, so it takes no more messages */
  closed: boolean;
  /** A message can be posted now: there is a control token, the thread is open and none is being posted */
  canPost: boolean;
  sending: boolean;
  /** Why the last post did not go through */
  sendNote: string | null;
  /** The proposals dismissed on this device */
  dismissed: ReadonlySet<number>;
  /** Each event's button, as this desk has pressed it */
  acts: ReadonlyMap<number, ChatAct>;
  /** Each ticket draft's File command from the desk commands, by `chatFileKey`; a draft filed from another device shows here too */
  filed: ReadonlyMap<string, ChatFileState>;
  /** Each command proposal of the thread on show by event id, from the command rows and this desk's own press until its row arrives */
  proposals: ReadonlyMap<number, ProposalState>;
  /** A close, reopen or label change is in flight */
  busy: boolean;
  /** Why the last close, reopen or label change did not go through */
  actionNote: string | null;
  /** The message search */
  search: ChatSearchUi;
};

/** A thread as shown: closed too when the function refused a message to it as closed */
const shownThread = (
  thread: ChatThread,
  closed: ReadonlySet<string>
): ChatThread =>
  closed.has(thread.id) ? { ...thread, status: 'closed' } : thread;

/** The chat as the page draws it */
export const chatModel = (
  state: DeskState,
  now: number,
  commands: readonly CommandRowLike[] = state.data.deskCommands ?? [],
  lookup: SourceLookup | null = null
): ChatModel => {
  const { chat, controls, data } = state;
  const available = controls.target !== null;
  const threads = data.chatThreads;
  const selectedId = chat.selected;
  const known =
    selectedId === null
      ? null
      : (threads?.find((t) => t.id === selectedId) ??
        chat.heads.get(selectedId) ??
        null);
  const selected = known && shownThread(known, chat.closed);
  const closed = selected !== null && isClosed(selected);
  const items = selectedId === null ? [] : (chat.events.get(selectedId) ?? []);
  const host = data.runs?.host;
  const proposals = new Map<number, ProposalState>();
  for (const item of items)
    if (item.kind === 'command-proposal')
      proposals.set(
        item.id,
        proposalState(item, commands, host, chat.acts.get(item.id), now)
      );
  return {
    available,
    threads,
    selected,
    selectedId,
    source:
      selected === null || lookup === null
        ? null
        : chatSource(
            selected.title,
            lookup.reel,
            lookup.deck,
            lookup.device,
            lookup.sentry
          ),
    pin:
      selectedId === null ? chat.pending : (chat.pins.get(selectedId) ?? null),
    items,
    loading: selectedId !== null && chat.loading.has(selectedId),
    readError:
      selectedId === null ? null : (chat.readErrors.get(selectedId) ?? null),
    closed,
    canPost: available && !closed && !chat.sending,
    sending: chat.sending,
    sendNote: chat.sendNote,
    dismissed: chat.dismissed,
    acts: chat.acts,
    filed: chatFileCommandStates(commands, now),
    proposals,
    busy: chat.busy,
    actionNote: chat.actionNote,
    search: chat.search
  };
};

const message = (error: unknown, fallback: string): string =>
  error instanceof ChatError || error instanceof CommandError
    ? error.message
    : fallback;

export type ChatDeps = {
  state: DeskState;
  /** Redraws the page after a change to the state */
  render: () => void;
  /** The host a command goes to, the one whose queue_state the desk reads; undefined when there is none */
  host: () => string | undefined;
};

export type ChatActions = {
  /** Shows a thread and reads what is new in it; null opens a new one */
  select: (thread: string | null) => void;
  /** Opens a new thread about an item, pinned at its top once its first message is posted */
  ask: (item: AskItem) => void;
  /** Reads the thread on show again, after the last event it has; call it when the thread list changes */
  sync: () => void;
  /** Posts a message to the thread on show, to a new thread when none is; the new thread then shows. True when the function took it */
  send: (text: string) => Promise<boolean>;
  /** Files a ticket draft of the thread on show */
  file: (event: number) => Promise<void>;
  /** Applies a ticket edit of the thread on show */
  applyEdit: (event: number) => Promise<void>;
  /** Presses a command proposal of the thread on show, after checking it against the rules the function applies */
  press: (event: number) => Promise<void>;
  /** Hides a proposal on this device */
  dismiss: (event: number) => void;
  /** Closes the thread on show; its row stands in at once, so it is read-only before Realtime delivers it */
  close: () => Promise<void>;
  /** Opens the closed thread on show again, so it takes messages at once */
  reopen: () => Promise<void>;
  /** Sets the whole label list of the thread on show; false when it was refused, with the note on the model */
  label: (labels: readonly string[]) => Promise<boolean>;
  /** Searches the messages for a query; under 2 characters it only clears the hits */
  search: (query: string) => Promise<void>;
};

export const createChatActions = ({
  state,
  render,
  host
}: ChatDeps): ChatActions => {
  /** Threads being read; `again` asks the read to go round once more for a row that moved meanwhile */
  const reading = new Map<string, { again: boolean }>();
  // The pins kept on this device; one set this visit wins
  for (const [id, item] of readPins())
    if (!state.chat.pins.has(id)) state.chat.pins.set(id, item);

  const thread = (id: string): ChatThread | undefined => {
    const { chat } = state;
    const known =
      state.data.chatThreads?.find((t) => t.id === id) ?? chat.heads.get(id);
    return known && shownThread(known, chat.closed);
  };

  /** Reads what is new in a thread, page by page */
  const readNew = async (id: string): Promise<void> => {
    const { chat } = state;
    const target = state.controls.target;
    if (!target) return;
    for (;;) {
      const loaded = chat.events.get(id) ?? [];
      const read = await readChat(target, id, lastChatEventId(loaded));
      chat.events.set(
        id,
        mergeChatEvents(chat.events.get(id) ?? [], read.events)
      );
      chat.heads.set(id, read.thread);
      render();
      if (!read.more || read.events.length === 0) return;
    }
  };

  const load = async (id: string): Promise<void> => {
    const { chat } = state;
    const running = reading.get(id);
    if (running) {
      running.again = true;
      return;
    }
    const run = { again: false };
    reading.set(id, run);
    chat.loading.add(id);
    render();
    try {
      do {
        run.again = false;
        await readNew(id);
        chat.readErrors.delete(id);
      } while (run.again);
    } catch (error) {
      chat.readErrors.set(id, message(error, 'The thread could not be read.'));
    } finally {
      reading.delete(id);
      chat.loading.delete(id);
      render();
    }
  };

  const select = (id: string | null): void => {
    state.chat.selected = id;
    // A new thread asked about an item is opened by `ask`, which sets it after this
    state.chat.pending = null;
    // A refused change on one thread says nothing about the next
    state.chat.actionNote = null;
    render();
    if (id !== null && state.controls.target) void load(id);
  };

  const ask = (item: AskItem): void => {
    select(null);
    state.chat.pending = item;
    render();
  };

  // Not told by the row's `updated_at`, which a read and the list may truncate differently: a read
  // after the last event is cheap and answers nothing when nothing is new
  const sync = (): void => {
    const id = state.chat.selected;
    if (id !== null && state.controls.target) void load(id);
  };

  const send = async (text: string): Promise<boolean> => {
    const { chat } = state;
    const target = state.controls.target;
    const body = text.trim();
    if (!target || body === '' || chat.sending) return false;
    if (body.length > CHAT_TEXT_MAX) {
      chat.sendNote = `A message holds at most ${CHAT_TEXT_MAX} characters.`;
      render();
      return false;
    }
    const open = chat.selected === null ? undefined : thread(chat.selected);
    if (open && isClosed(open)) {
      chat.sendNote = 'The thread is closed. Start a new one.';
      render();
      return false;
    }
    chat.sending = true;
    chat.sendNote = null;
    render();
    const to = chat.selected;
    const pin = to === null ? chat.pending : null;
    try {
      const posted = await postChat(target, to, body);
      if (pin) {
        chat.pins.set(posted.thread, pin);
        writePins(chat.pins);
      }
      // A newer Ask started meanwhile keeps the pending item and the selection
      const superseded = pin !== null && chat.pending !== pin;
      if (pin && !superseded) chat.pending = null;
      // A new thread comes on show; one the viewer left meanwhile stays as it is
      if (
        !superseded &&
        (chat.selected === null || chat.selected === posted.thread)
      )
        chat.selected = posted.thread;
      void load(posted.thread);
      return true;
    } catch (error) {
      // A closed thread takes no message: the composer goes without waiting for its row
      if (to !== null && error instanceof ChatError && error.code === 'closed')
        chat.closed.add(to);
      chat.sendNote = message(error, 'The message was not sent.');
      return false;
    } finally {
      chat.sending = false;
      render();
    }
  };

  /** An event of the thread on show, by id */
  const eventOnShow = (event: number): ChatItem | undefined => {
    const { chat } = state;
    return chat.selected === null
      ? undefined
      : chat.events.get(chat.selected)?.find((e) => e.id === event);
  };

  /** Sends one command for a card; the reply stands in for its row until Realtime delivers it */
  const act = async (
    event: number,
    run: (
      target: NonNullable<DeskState['controls']['target']>,
      host: string
    ) => ReturnType<typeof sendCommand>,
    kind: string,
    args: Json
  ): Promise<void> => {
    const { chat } = state;
    const target = state.controls.target;
    const where = host();
    const current = chat.acts.get(event);
    if (current?.state === 'sending') return;
    if (!target || !where) {
      chat.acts.set(event, {
        state: 'refused',
        note: 'The desk cannot send commands now.'
      });
      render();
      return;
    }
    chat.acts.set(event, { state: 'sending' });
    render();
    try {
      const reply = await run(target, where);
      if (reply.status === 'refused') {
        chat.acts.set(event, {
          state: 'refused',
          note: reply.note ?? 'refused'
        });
        return;
      }
      chat.acts.set(event, {
        state: 'sent',
        status: reply.status,
        note: reply.note
      });
      const stored = state.data.deskCommands;
      if (stored && !stored.some((row) => row.id === reply.id)) {
        const at = new Date().toISOString();
        state.data.deskCommands = [
          ...stored,
          {
            id: reply.id,
            at,
            host: where,
            kind,
            args,
            actor: 'desk',
            status: reply.status,
            applied_at: reply.status === 'pending' ? null : at,
            note: reply.note
          }
        ];
      }
    } catch (error) {
      chat.acts.set(event, {
        state: 'refused',
        note: message(error, 'The command failed.')
      });
    } finally {
      render();
    }
  };

  const file = async (event: number): Promise<void> => {
    const draft = eventOnShow(event);
    const id = state.chat.selected;
    if (draft?.kind !== 'ticket-draft' || id === null) return;
    const args = { thread: id, event };
    await act(
      event,
      (target, where) => sendCommand(target, where, 'chat-file', args),
      'chat-file',
      args
    );
  };

  const applyEdit = async (event: number): Promise<void> => {
    const edit = eventOnShow(event);
    const id = state.chat.selected;
    if (edit?.kind !== 'ticket-edit' || id === null) return;
    const args = { thread: id, event };
    await act(
      event,
      (target, where) => sendCommand(target, where, 'chat-edit', args),
      'chat-edit',
      args
    );
  };

  const press = async (event: number): Promise<void> => {
    const proposal = eventOnShow(event);
    if (proposal?.kind !== 'command-proposal') return;
    const checked = checkProposal(proposal.body.kind, proposal.body.args);
    if (!checked.ok) {
      state.chat.acts.set(event, { state: 'refused', note: checked.reason });
      render();
      return;
    }
    await act(
      event,
      (target, where) => sendCommand(target, where, checked.kind, checked.args),
      checked.kind,
      checked.args
    );
  };

  const dismiss = (event: number): void => {
    state.chat.dismissed.add(event);
    render();
  };

  /** Runs one change to the thread on show and applies the row it answers with, until Realtime delivers the same */
  const change = async (
    run: (
      target: NonNullable<DeskState['controls']['target']>,
      id: string
    ) => Promise<ChatThread>
  ): Promise<boolean> => {
    const { chat } = state;
    const target = state.controls.target;
    const id = chat.selected;
    if (!target || id === null || chat.busy) return false;
    chat.busy = true;
    chat.actionNote = null;
    render();
    try {
      const row = await run(target, id);
      chat.heads.set(id, row);
      const listed = state.data.chatThreads;
      if (listed)
        state.data.chatThreads = listed.map((t) => (t.id === id ? row : t));
      // The thread's own row says what it is now, not the mark of an earlier refusal
      chat.closed.delete(id);
      return true;
    } catch (error) {
      // Only on the thread it was for: another thread shown meanwhile didn't fail
      if (chat.selected === id)
        chat.actionNote = message(error, 'The change was not made.');
      return false;
    } finally {
      chat.busy = false;
      render();
    }
  };

  const close = async (): Promise<void> => {
    await change((target, id) => closeChat(target, id));
  };

  const reopen = async (): Promise<void> => {
    await change((target, id) => reopenChat(target, id));
  };

  const label = async (labels: readonly string[]): Promise<boolean> => {
    const normalized = normalizeChatLabels(labels);
    if (normalized === null) {
      state.chat.actionNote = `A thread takes at most ${CHAT_LABELS_MAX} labels, each 1 to 24 of a-z, 0-9 and -.`;
      render();
      return false;
    }
    return change((target, id) => labelChat(target, id, normalized));
  };

  /** The search in flight, so an answer to an older query is dropped */
  let searchRun = 0;

  const search = async (query: string): Promise<void> => {
    const { chat } = state;
    const target = state.controls.target;
    const q = query.trim().slice(0, CHAT_SEARCH_MAX);
    if (q === chat.search.query && chat.search.error === null) return;
    const run = ++searchRun;
    if (!target || q.length < CHAT_SEARCH_MIN) {
      // No query is recorded without a token, so the same query searches once one arrives
      chat.search = {
        query: target ? q : '',
        hits: [],
        loading: false,
        error: null
      };
      render();
      return;
    }
    chat.search = { query: q, hits: [], loading: true, error: null };
    render();
    try {
      const hits = await searchChat(target, q);
      if (run === searchRun)
        chat.search = { query: q, hits, loading: false, error: null };
    } catch (error) {
      if (run === searchRun)
        chat.search = {
          query: q,
          hits: [],
          loading: false,
          error: message(error, 'The search failed.')
        };
    } finally {
      if (run === searchRun) render();
    }
  };

  return {
    select,
    ask,
    sync,
    send,
    file,
    applyEdit,
    press,
    dismiss,
    close,
    reopen,
    label,
    search
  };
};
